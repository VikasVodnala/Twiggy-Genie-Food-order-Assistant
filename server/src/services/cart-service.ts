
import type { Pool, PoolClient } from 'pg';
import {
  MAX_ITEM_QUANTITY,
  calculateEta,
  calculatePricingBreakdown,
} from '../policies/budget-eta-policy.js';
import { validateDishForProfile } from '../policies/diet-allergen-policy.js';
import type {
  AuthContext,
  CartItemView,
  CartView,
  PolicyViolation,
} from '../types.js';
import { randomId } from '../utils/crypto.js';
import { DomainError } from '../utils/errors.js';
import { runInTransaction } from '../database/db.js';
import { getDishById, getRestaurantById } from './catalogue-service.js';

type DbConnection = Pool | PoolClient;

interface CartRow {
  id: string;
  restaurant_id: string | null;
  version: number;
  updated_at: string;
}

async function ensureCartRow(
  db: DbConnection,
  userId: string
): Promise<CartRow> {
  const now = new Date().toISOString();

  await db.query(
    `
      INSERT INTO carts (
        id, user_id, restaurant_id, version, status, created_at, updated_at
      )
      VALUES ($1, $2, NULL, 1, 'active', $3, $3)
      ON CONFLICT (user_id) DO NOTHING
    `,
    [randomId('cart'), userId, now]
  );

  const result = await db.query<CartRow>(
    `
      SELECT id, restaurant_id, version, updated_at
      FROM carts
      WHERE user_id = $1
      LIMIT 1
      FOR UPDATE
    `,
    [userId]
  );

  if (!result.rows[0]) {
    throw new DomainError(
      500,
      'CART_CREATE_FAILED',
      'Unable to create or load your cart.'
    );
  }

  return result.rows[0];
}

async function invalidateOpenConfirmationsForCart(
  db: DbConnection,
  cartId: string
): Promise<void> {
  await db.query(
    `
      UPDATE order_confirmations
      SET expires_at = $1
      WHERE cart_id = $2 AND consumed_at IS NULL
    `,
    [new Date(Date.now() - 1000).toISOString(), cartId]
  );
}

export async function viewCart(
  db: DbConnection,
  auth: AuthContext,
  addressId?: string
): Promise<CartView> {
  const cart = await ensureCartRow(db, auth.user.id);

  const itemResult = await db.query<{
    id: string;
    dish_id: string;
    quantity: number;
    unit_price_snapshot_paise: number;
  }>(
    `
      SELECT id, dish_id, quantity, unit_price_snapshot_paise
      FROM cart_items
      WHERE cart_id = $1
      ORDER BY created_at ASC
    `,
    [cart.id]
  );

  const itemRows = itemResult.rows;

  if (itemRows.length === 0 || !cart.restaurant_id) {
    return {
      id: cart.id,
      user_id: auth.user.id,
      version: cart.version,
      restaurant: null,
      items: [],
      item_count: 0,
      pricing: calculatePricingBreakdown({
        subtotalPaise: 0,
        deliveryFeeBasePaise: 0,
        distanceKm: 0,
        budgetPaise: auth.profile.default_budget_paise,
      }),
      eta: null,
      valid_for_checkout: false,
      violations: [],
      updated_at: cart.updated_at,
    };
  }

  const restaurant = await getRestaurantById(db, cart.restaurant_id);

  const address = addressId
    ? auth.addresses.find((a) => a.id === addressId) ?? auth.defaultAddress
    : auth.defaultAddress;

  const userLat = address?.latitude ?? restaurant.latitude;
  const userLng = address?.longitude ?? restaurant.longitude;

  const violations: PolicyViolation[] = [];

  if (!restaurant.is_open) {
    violations.push({
      code: 'RESTAURANT_CLOSED',
      message: `${restaurant.name} is currently closed and cannot accept orders.`,
    });
  }

  const items: CartItemView[] = [];
  let subtotalPaise = 0;
  let itemCount = 0;
  let maxPrep = restaurant.base_prep_minutes;

  for (const row of itemRows) {
    const dish = await getDishById(db, row.dish_id);

    const dishViolations = validateDishForProfile(
      {
        diet: auth.profile.diet,
        allergens: auth.profile.allergens,
      },
      dish
    );

    violations.push(...dishViolations);

    const lineTotal = dish.price_paise * row.quantity;

    subtotalPaise += lineTotal;
    itemCount += row.quantity;
    maxPrep = Math.max(maxPrep, dish.prep_time_minutes);

    items.push({
      id: row.id,
      dish_id: dish.id,
      dish_name: dish.name,
      category: dish.category,
      image_url: dish.image_url,
      quantity: row.quantity,
      unit_price_paise: dish.price_paise,
      line_total_paise: lineTotal,
      is_veg: dish.is_veg,
      contains_egg: dish.contains_egg,
      is_jain_friendly: dish.is_jain_friendly,
      spice_level: dish.spice_level,
      allergens_contains: dish.allergens_contains,
      allergens_may_contain: dish.allergens_may_contain,
      allergen_data_status: dish.allergen_data_status,
      is_available: dish.is_available,
      policy_issues: dishViolations,
    });
  }

  const eta = calculateEta(
    maxPrep,
    restaurant.latitude,
    restaurant.longitude,
    userLat,
    userLng
  );

  const pricing = calculatePricingBreakdown({
    subtotalPaise,
    deliveryFeeBasePaise: restaurant.delivery_fee_base_paise,
    distanceKm: eta.distance_km,
    budgetPaise: auth.profile.default_budget_paise,
  });

  if (subtotalPaise < restaurant.min_order_paise) {
    violations.push({
      code: 'MINIMUM_ORDER_NOT_MET',
      message: `Minimum order for ${restaurant.name} is ₹${(
        restaurant.min_order_paise / 100
      ).toFixed(0)}. Add ₹${(
        (restaurant.min_order_paise - subtotalPaise) /
        100
      ).toFixed(0)} more.`,
    });
  }

  return {
    id: cart.id,
    user_id: auth.user.id,
    version: cart.version,
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      is_open: restaurant.is_open,
      min_order_paise: restaurant.min_order_paise,
      image_url: restaurant.image_url,
      cuisines: restaurant.cuisines,
    },
    items,
    item_count: itemCount,
    pricing,
    eta,
    valid_for_checkout: violations.length === 0 && items.length > 0,
    violations,
    updated_at: cart.updated_at,
  };
}

export async function addToCart(
  db: Pool,
  auth: AuthContext,
  input: {
    dish_id: string;
    quantity: number;
    replace_restaurant?: boolean;
  }
): Promise<CartView> {
  const quantity = Math.round(input.quantity);

  if (
    !Number.isFinite(quantity) ||
    quantity < 1 ||
    quantity > MAX_ITEM_QUANTITY
  ) {
    throw new DomainError(
      400,
      'QUANTITY_INVALID',
      `Quantity must be an integer between 1 and ${MAX_ITEM_QUANTITY}.`
    );
  }

  const dish = await getDishById(db, input.dish_id);
  const restaurant = await getRestaurantById(db, dish.restaurant_id);

  if (!restaurant.is_open) {
    throw new DomainError(
      400,
      'RESTAURANT_CLOSED',
      `${restaurant.name} is currently closed and cannot accept new orders.`
    );
  }

  const policyViolations = validateDishForProfile(
    {
      diet: auth.profile.diet,
      allergens: auth.profile.allergens,
    },
    dish
  );

  if (policyViolations.length > 0) {
    const primary = policyViolations[0];

    throw new DomainError(
      400,
      primary.code,
      primary.message,
      { violations: policyViolations }
    );
  }

  await runInTransaction(db, async (client) => {
    const cart = await ensureCartRow(client, auth.user.id);
    const now = new Date().toISOString();

    if (cart.restaurant_id && cart.restaurant_id !== restaurant.id) {
      const countResult = await client.query<{ cnt: string }>(
        `
          SELECT COUNT(*)::text AS cnt
          FROM cart_items
          WHERE cart_id = $1
        `,
        [cart.id]
      );

      const existingCount = Number(countResult.rows[0]?.cnt ?? 0);

      if (existingCount > 0) {
        if (!input.replace_restaurant) {
          const currentRestaurant = await getRestaurantById(
            client,
            cart.restaurant_id
          );

          throw new DomainError(
            409,
            'DIFFERENT_RESTAURANT',
            `Your cart already contains items from "${currentRestaurant.name}". Clear the cart or confirm replacing it to add items from "${restaurant.name}".`,
            {
              current_restaurant_id: currentRestaurant.id,
              current_restaurant_name: currentRestaurant.name,
            }
          );
        }

        await client.query(
          'DELETE FROM cart_items WHERE cart_id = $1',
          [cart.id]
        );
      }
    }

    const existingResult = await client.query<{
      id: string;
      quantity: number;
    }>(
      `
        SELECT id, quantity
        FROM cart_items
        WHERE cart_id = $1 AND dish_id = $2
        LIMIT 1
      `,
      [cart.id, dish.id]
    );

    const existingItem = existingResult.rows[0];

    if (existingItem) {
      const nextQty = existingItem.quantity + quantity;

      if (nextQty > MAX_ITEM_QUANTITY) {
        throw new DomainError(
          400,
          'QUANTITY_INVALID',
          `Maximum quantity per item is ${MAX_ITEM_QUANTITY}.`
        );
      }

      await client.query(
        `
          UPDATE cart_items
          SET quantity = $1,
              unit_price_snapshot_paise = $2,
              updated_at = $3
          WHERE id = $4
        `,
        [nextQty, dish.price_paise, now, existingItem.id]
      );
    } else {
      await client.query(
        `
          INSERT INTO cart_items (
            id, cart_id, dish_id, quantity,
            unit_price_snapshot_paise, created_at, updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $6)
        `,
        [
          randomId('ci'),
          cart.id,
          dish.id,
          quantity,
          dish.price_paise,
          now,
        ]
      );
    }

    await client.query(
      `
        UPDATE carts
        SET restaurant_id = $1,
            version = version + 1,
            updated_at = $2
        WHERE id = $3
      `,
      [restaurant.id, now, cart.id]
    );

    await invalidateOpenConfirmationsForCart(client, cart.id);
  });

  return viewCart(db, auth);
}

export async function updateCartItemQuantity(
  db: Pool,
  auth: AuthContext,
  cartItemIdOrDishId: string,
  quantity: number
): Promise<CartView> {
  await runInTransaction(db, async (client) => {
    const cart = await ensureCartRow(client, auth.user.id);

    const itemResult = await client.query<{
      id: string;
      dish_id: string;
    }>(
      `
        SELECT id, dish_id
        FROM cart_items
        WHERE cart_id = $1
          AND (id = $2 OR dish_id = $2)
        LIMIT 1
      `,
      [cart.id, cartItemIdOrDishId]
    );

    const item = itemResult.rows[0];

    if (!item) {
      throw new DomainError(
        404,
        'NOT_FOUND',
        'Cart item not found in your cart.'
      );
    }

    const now = new Date().toISOString();
    const nextQty = Math.round(quantity);

    if (nextQty <= 0) {
      await client.query(
        'DELETE FROM cart_items WHERE id = $1',
        [item.id]
      );
    } else {
      if (
        !Number.isFinite(nextQty) ||
        nextQty > MAX_ITEM_QUANTITY
      ) {
        throw new DomainError(
          400,
          'QUANTITY_INVALID',
          `Maximum quantity per item is ${MAX_ITEM_QUANTITY}.`
        );
      }

      await client.query(
        `
          UPDATE cart_items
          SET quantity = $1, updated_at = $2
          WHERE id = $3
        `,
        [nextQty, now, item.id]
      );
    }

    const remainingResult = await client.query<{ cnt: string }>(
      `
        SELECT COUNT(*)::text AS cnt
        FROM cart_items
        WHERE cart_id = $1
      `,
      [cart.id]
    );

    const remaining = Number(remainingResult.rows[0]?.cnt ?? 0);

    await client.query(
      `
        UPDATE carts
        SET restaurant_id = $1,
            version = version + 1,
            updated_at = $2
        WHERE id = $3
      `,
      [remaining === 0 ? null : cart.restaurant_id, now, cart.id]
    );

    await invalidateOpenConfirmationsForCart(client, cart.id);
  });

  return viewCart(db, auth);
}

export async function removeCartItem(
  db: Pool,
  auth: AuthContext,
  cartItemIdOrDishId: string
): Promise<CartView> {
  return updateCartItemQuantity(
    db,
    auth,
    cartItemIdOrDishId,
    0
  );
}

export async function clearCart(
  db: Pool,
  auth: AuthContext
): Promise<CartView> {
  await runInTransaction(db, async (client) => {
    const cart = await ensureCartRow(client, auth.user.id);
    const now = new Date().toISOString();

    await client.query(
      'DELETE FROM cart_items WHERE cart_id = $1',
      [cart.id]
    );

    await client.query(
      `
        UPDATE carts
        SET restaurant_id = NULL,
            version = version + 1,
            updated_at = $1
        WHERE id = $2
      `,
      [now, cart.id]
    );

    await invalidateOpenConfirmationsForCart(client, cart.id);
  });

  return viewCart(db, auth);
}
