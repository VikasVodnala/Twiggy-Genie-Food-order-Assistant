import type { DatabaseSync } from 'node:sqlite';
import {
  MAX_ITEM_QUANTITY,
  calculateEta,
  calculatePricingBreakdown,
} from '../policies/budget-eta-policy.js';
import { validateDishForProfile } from '../policies/diet-allergen-policy.js';
import type { AuthContext, CartItemView, CartView, PolicyViolation } from '../types.js';
import { randomId } from '../utils/crypto.js';
import { DomainError } from '../utils/errors.js';
import { getDishById, getRestaurantById } from './catalogue-service.js';

function ensureCartRow(db: DatabaseSync, userId: string): { id: string; restaurant_id: string | null; version: number; updated_at: string } {
  const existing = db
    .prepare('SELECT id, restaurant_id, version, updated_at FROM carts WHERE user_id = ?')
    .get(userId) as
    | { id: string; restaurant_id: string | null; version: number; updated_at: string }
    | undefined;

  if (existing) return existing;

  const id = randomId('cart');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO carts (id, user_id, restaurant_id, version, status, created_at, updated_at)
    VALUES (?, ?, NULL, 1, 'active', ?, ?)
  `).run(id, userId, now, now);

  return { id, restaurant_id: null, version: 1, updated_at: now };
}

function invalidateOpenConfirmationsForCart(db: DatabaseSync, cartId: string): void {
  db.prepare(`
    UPDATE order_confirmations
    SET expires_at = ?
    WHERE cart_id = ? AND consumed_at IS NULL
  `).run(new Date(Date.now() - 1000).toISOString(), cartId);
}

export function viewCart(db: DatabaseSync, auth: AuthContext, addressId?: string): CartView {
  const cart = ensureCartRow(db, auth.user.id);

  const itemRows = db
    .prepare('SELECT id, dish_id, quantity, unit_price_snapshot_paise FROM cart_items WHERE cart_id = ? ORDER BY created_at ASC')
    .all(cart.id) as Array<{
    id: string;
    dish_id: string;
    quantity: number;
    unit_price_snapshot_paise: number;
  }>;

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

  const restaurant = getRestaurantById(db, cart.restaurant_id);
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
    const dish = getDishById(db, row.dish_id);
    const dishViolations = validateDishForProfile(
      { diet: auth.profile.diet, allergens: auth.profile.allergens },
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

  const eta = calculateEta(maxPrep, restaurant.latitude, restaurant.longitude, userLat, userLng);
  const pricing = calculatePricingBreakdown({
    subtotalPaise,
    deliveryFeeBasePaise: restaurant.delivery_fee_base_paise,
    distanceKm: eta.distance_km,
    budgetPaise: auth.profile.default_budget_paise,
  });

  if (subtotalPaise < restaurant.min_order_paise) {
    violations.push({
      code: 'MINIMUM_ORDER_NOT_MET',
      message: `Minimum order for ${restaurant.name} is ₹${(restaurant.min_order_paise / 100).toFixed(0)}. Add ₹${((restaurant.min_order_paise - subtotalPaise) / 100).toFixed(0)} more.`,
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

export function addToCart(
  db: DatabaseSync,
  auth: AuthContext,
  input: { dish_id: string; quantity: number; replace_restaurant?: boolean }
): CartView {
  const quantity = Math.round(input.quantity);
  if (!Number.isFinite(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
    throw new DomainError(
      400,
      'QUANTITY_INVALID',
      `Quantity must be an integer between 1 and ${MAX_ITEM_QUANTITY}.`
    );
  }

  const dish = getDishById(db, input.dish_id);
  const restaurant = getRestaurantById(db, dish.restaurant_id);

  if (!restaurant.is_open) {
    throw new DomainError(
      400,
      'RESTAURANT_CLOSED',
      `${restaurant.name} is currently closed and cannot accept new orders.`
    );
  }

  // Strict server-side dietary, allergen, and availability validation!
  const policyViolations = validateDishForProfile(
    { diet: auth.profile.diet, allergens: auth.profile.allergens },
    dish
  );
  if (policyViolations.length > 0) {
    const primary = policyViolations[0];
    throw new DomainError(400, primary.code, primary.message, { violations: policyViolations });
  }

  const cart = ensureCartRow(db, auth.user.id);
  const now = new Date().toISOString();

  if (cart.restaurant_id && cart.restaurant_id !== restaurant.id) {
    const existingCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM cart_items WHERE cart_id = ?').get(cart.id) as { cnt: number }
    ).cnt;
    if (existingCount > 0) {
      if (!input.replace_restaurant) {
        const currentRest = getRestaurantById(db, cart.restaurant_id);
        throw new DomainError(
          409,
          'DIFFERENT_RESTAURANT',
          `Your cart already contains items from "${currentRest.name}". Clear the cart or confirm replacing it to add items from "${restaurant.name}".`,
          { current_restaurant_id: currentRest.id, current_restaurant_name: currentRest.name }
        );
      }
      db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cart.id);
    }
  }

  const existingItem = db
    .prepare('SELECT id, quantity FROM cart_items WHERE cart_id = ? AND dish_id = ?')
    .get(cart.id, dish.id) as { id: string; quantity: number } | undefined;

  if (existingItem) {
    const nextQty = existingItem.quantity + quantity;
    if (nextQty > MAX_ITEM_QUANTITY) {
      throw new DomainError(
        400,
        'QUANTITY_INVALID',
        `Maximum quantity per item is ${MAX_ITEM_QUANTITY}.`
      );
    }
    db.prepare(`
      UPDATE cart_items
      SET quantity = ?, unit_price_snapshot_paise = ?, updated_at = ?
      WHERE id = ?
    `).run(nextQty, dish.price_paise, now, existingItem.id);
  } else {
    db.prepare(`
      INSERT INTO cart_items (id, cart_id, dish_id, quantity, unit_price_snapshot_paise, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomId('ci'), cart.id, dish.id, quantity, dish.price_paise, now, now);
  }

  db.prepare(`
    UPDATE carts SET restaurant_id = ?, version = version + 1, updated_at = ? WHERE id = ?
  `).run(restaurant.id, now, cart.id);
  invalidateOpenConfirmationsForCart(db, cart.id);

  return viewCart(db, auth);
}

export function updateCartItemQuantity(
  db: DatabaseSync,
  auth: AuthContext,
  cartItemIdOrDishId: string,
  quantity: number
): CartView {
  const cart = ensureCartRow(db, auth.user.id);
  const item = db
    .prepare('SELECT id, dish_id FROM cart_items WHERE cart_id = ? AND (id = ? OR dish_id = ?)')
    .get(cart.id, cartItemIdOrDishId, cartItemIdOrDishId) as
    | { id: string; dish_id: string }
    | undefined;

  if (!item) {
    throw new DomainError(404, 'NOT_FOUND', 'Cart item not found in your cart.');
  }

  const now = new Date().toISOString();
  const nextQty = Math.round(quantity);

  if (nextQty <= 0) {
    db.prepare('DELETE FROM cart_items WHERE id = ?').run(item.id);
  } else {
    if (nextQty > MAX_ITEM_QUANTITY) {
      throw new DomainError(400, 'QUANTITY_INVALID', `Maximum quantity per item is ${MAX_ITEM_QUANTITY}.`);
    }
    db.prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ?').run(
      nextQty,
      now,
      item.id
    );
  }

  const remaining = (
    db.prepare('SELECT COUNT(*) as cnt FROM cart_items WHERE cart_id = ?').get(cart.id) as { cnt: number }
  ).cnt;

  db.prepare(`
    UPDATE carts
    SET restaurant_id = ?, version = version + 1, updated_at = ?
    WHERE id = ?
  `).run(remaining === 0 ? null : cart.restaurant_id, now, cart.id);

  invalidateOpenConfirmationsForCart(db, cart.id);
  return viewCart(db, auth);
}

export function removeCartItem(db: DatabaseSync, auth: AuthContext, cartItemIdOrDishId: string): CartView {
  return updateCartItemQuantity(db, auth, cartItemIdOrDishId, 0);
}

export function clearCart(db: DatabaseSync, auth: AuthContext): CartView {
  const cart = ensureCartRow(db, auth.user.id);
  const now = new Date().toISOString();
  db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cart.id);
  db.prepare('UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ? WHERE id = ?').run(
    now,
    cart.id
  );
  invalidateOpenConfirmationsForCart(db, cart.id);
  return viewCart(db, auth);
}
