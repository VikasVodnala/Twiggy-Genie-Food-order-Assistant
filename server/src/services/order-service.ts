
import { EventEmitter } from 'node:events';
import type { Pool, PoolClient } from 'pg';
import { config } from '../config.js';
import { runInTransaction } from '../database/db.js';
import { HIGH_VALUE_THRESHOLD_PAISE } from '../policies/budget-eta-policy.js';
import {
  canCancelOrder,
  isValidTransition,
} from '../policies/sanitization-and-lifecycle.js';
import type {
  AuthContext,
  OrderPreview,
  OrderStatus,
  OrderStatusEvent,
  OrderView,
} from '../types.js';
import {
  computeCartSnapshotHash,
  formatRupees,
  generateConfirmationId,
  randomId,
} from '../utils/crypto.js';
import { DomainError } from '../utils/errors.js';
import { viewCart } from './cart-service.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

interface RawConfirmationRow {
  id: string;
  user_id: string;
  cart_id: string;
  cart_version: number;
  cart_hash: string;
  address_id: string;
  restaurant_id: string;
  subtotal_paise: number;
  delivery_fee_paise: number;
  platform_fee_paise: number;
  tax_paise: number;
  total_paise: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
  eta_basis: string;
  high_value_required: boolean;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

interface RawOrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_image_url: string;
  address_json: string;
  status: OrderStatus;
  subtotal_paise: number;
  delivery_fee_paise: number;
  platform_fee_paise: number;
  tax_paise: number;
  total_paise: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
  eta_basis: string;
  cancellation_reason: string | null;
  is_simulated: boolean;
  created_at: string;
  updated_at: string;
}

function parseAddress(value: string): OrderView['address'] {
  return (typeof value === 'string' ? JSON.parse(value) : value) as OrderView['address'];
}

function createCartHash(
  auth: AuthContext,
  cart: Awaited<ReturnType<typeof viewCart>>,
  addressId: string
): string {
  if (!cart.restaurant) {
    throw new DomainError(
      400,
      'CART_CHANGED',
      'Your cart no longer has a restaurant selected.'
    );
  }

  return computeCartSnapshotHash({
    userId: auth.user.id,
    cartId: cart.id,
    cartVersion: cart.version,
    restaurantId: cart.restaurant.id,
    addressId,
    totalPaise: cart.pricing.total_paise,
    items: cart.items.map((item) => ({
      dish_id: item.dish_id,
      quantity: item.quantity,
      unit_price_paise: item.unit_price_paise,
    })),
  });
}

export async function previewOrder(
  db: Pool,
  auth: AuthContext,
  options?: { address_id?: string; enforce_budget?: boolean }
): Promise<OrderPreview> {
  const address = options?.address_id
    ? auth.addresses.find((a) => a.id === options.address_id)
    : auth.defaultAddress;

  if (!address) {
    throw new DomainError(
      400,
      'BAD_REQUEST',
      'A valid delivery address belonging to your account is required.'
    );
  }

  const cart = await viewCart(db, auth, address.id);

  if (!cart.id || !cart.restaurant || cart.items.length === 0 || !cart.eta) {
    throw new DomainError(
      400,
      'BAD_REQUEST',
      'Your cart is empty. Add items before previewing an order.'
    );
  }

  if (cart.violations.length > 0) {
    const first = cart.violations[0];
    throw new DomainError(400, first.code, first.message, {
      violations: cart.violations,
    });
  }

  if (options?.enforce_budget && !cart.pricing.within_budget) {
    throw new DomainError(
      400,
      'BUDGET_EXCEEDED',
      `Final payable total ${formatRupees(cart.pricing.total_paise)} (including fees & GST) exceeds your budget of ${formatRupees(cart.pricing.budget_paise ?? 0)}.`,
      {
        total_paise: cart.pricing.total_paise,
        budget_paise: cart.pricing.budget_paise,
      }
    );
  }

  const confirmationId = generateConfirmationId();
  const cartHash = createCartHash(auth, cart, address.id);
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + config.confirmationTtlMinutes * 60 * 1000
  );
  const highValueRequired =
    cart.pricing.total_paise > HIGH_VALUE_THRESHOLD_PAISE;

  await runInTransaction(db, async (client) => {
    const lockedCart = await client.query<{ version: number }>(
      'SELECT version FROM carts WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [cart.id, auth.user.id]
    );

    if (
      !lockedCart.rows[0] ||
      lockedCart.rows[0].version !== cart.version
    ) {
      throw new DomainError(
        409,
        'CART_CHANGED',
        'Your cart changed while the preview was being prepared. Please preview the order again.'
      );
    }

    await client.query(
      `
        UPDATE order_confirmations
        SET expires_at = $1
        WHERE cart_id = $2 AND consumed_at IS NULL
      `,
      [new Date(now.getTime() - 1000).toISOString(), cart.id]
    );

    await client.query(
      `
        INSERT INTO order_confirmations (
          id, user_id, cart_id, cart_version, cart_hash, address_id, restaurant_id,
          subtotal_paise, delivery_fee_paise, platform_fee_paise, tax_paise, total_paise,
          eta_min_minutes, eta_max_minutes, eta_basis, high_value_required, expires_at, created_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12,
          $13, $14, $15, $16, $17, $18
        )
      `,
      [
        confirmationId,
        auth.user.id,
        cart.id,
        cart.version,
        cartHash,
        address.id,
        cart.restaurant.id,
        cart.pricing.subtotal_paise,
        cart.pricing.delivery_fee_paise,
        cart.pricing.platform_fee_paise,
        cart.pricing.tax_paise,
        cart.pricing.total_paise,
        cart.eta.eta_min_minutes,
        cart.eta.eta_max_minutes,
        cart.eta.basis,
        highValueRequired,
        expiresAt.toISOString(),
        now.toISOString(),
      ]
    );
  });

  const notes: string[] = [
    `All ${cart.items.length} item(s) passed diet (${auth.profile.diet ?? 'unspecified'}) and allergen validation.`,
  ];

  if (!cart.pricing.within_budget && cart.pricing.budget_paise !== null) {
    notes.push(
      `Heads up: payable total ${formatRupees(cart.pricing.total_paise)} exceeds your default budget of ${formatRupees(cart.pricing.budget_paise)}.`
    );
  }

  if (highValueRequired) {
    notes.push(
      'High-value order (> ₹2,000): an additional explicit confirmation is required before placement.'
    );
  }

  return {
    confirmation_id: confirmationId,
    cart_id: cart.id,
    cart_version: cart.version,
    cart_hash: cartHash,
    restaurant: {
      id: cart.restaurant.id,
      name: cart.restaurant.name,
      city: cart.restaurant.city,
      is_open: cart.restaurant.is_open,
      image_url: cart.restaurant.image_url,
    },
    address,
    items: cart.items,
    pricing: cart.pricing,
    eta: cart.eta,
    diet_allergen_check: {
      passed: true,
      diet: auth.profile.diet,
      allergens_checked: auth.profile.allergens,
      notes,
    },
    high_value_confirmation_required: highValueRequired,
    confirmation_prompt: highValueRequired
      ? `This is a high-value order totalling ${formatRupees(cart.pricing.total_paise)} (including fees & GST) to ${address.area}, estimated in ${cart.eta.eta_min_minutes}–${cart.eta.eta_max_minutes} minutes. Please confirm explicitly that you want to place this order above ₹2,000.`
      : `Your total is ${formatRupees(cart.pricing.total_paise)}, including fees & GST. Deliver to ${address.area}, estimated in ${cart.eta.eta_min_minutes}–${cart.eta.eta_max_minutes} minutes. Should I place this order?`,
    expires_at: expiresAt.toISOString(),
    created_at: now.toISOString(),
  };
}

/**
 * Places an order atomically.
 * The user, cart and confirmation rows are locked before the live cart
 * is revalidated. Order creation and cart clearing commit together.
 */
export async function placeOrder(
  db: Pool,
  auth: AuthContext,
  input: {
    confirmation_id: string;
    idempotency_key?: string;
    high_value_confirmed?: boolean;
  }
): Promise<OrderView> {
  if (!input.confirmation_id || typeof input.confirmation_id !== 'string') {
    throw new DomainError(
      400,
      'CONFIRMATION_INVALID',
      'A valid confirmation_id from preview_order is required.'
    );
  }

  // Obtain the cart ID so the transaction can lock the cart before
  // locking the confirmation, matching previewOrder's lock order.
  const lookup = await db.query<{ cart_id: string }>(
    'SELECT cart_id FROM order_confirmations WHERE id = $1',
    [input.confirmation_id]
  );

  if (!lookup.rows[0]) {
    throw new DomainError(
      400,
      'CONFIRMATION_INVALID',
      'Confirmation ID not found. Please call preview_order first.'
    );
  }

  const confirmationCartId = lookup.rows[0].cart_id;

  const orderId = await runInTransaction(db, async (client: PoolClient) => {
    // Serialize submissions for this user, including idempotent retries.
    const userResult = await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [auth.user.id]
    );

    if (!userResult.rows[0]) {
      throw new DomainError(401, 'UNAUTHORIZED', 'User account not found.');
    }

    if (input.idempotency_key) {
      const existing = await client.query<{ id: string }>(
        `
          SELECT id
          FROM orders
          WHERE user_id = $1 AND idempotency_key = $2
          LIMIT 1
        `,
        [auth.user.id, input.idempotency_key]
      );

      if (existing.rows[0]) {
        return existing.rows[0].id;
      }
    }

    // Lock the cart first to keep lock ordering consistent with previewOrder
    // and the cart mutation service.
    const cartLock = await client.query<{ id: string }>(
      'SELECT id FROM carts WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [confirmationCartId, auth.user.id]
    );

    if (!cartLock.rows[0]) {
      throw new DomainError(
        409,
        'CART_CHANGED',
        'Your cart no longer exists. Please preview the order again.'
      );
    }

    const confirmationResult = await client.query<RawConfirmationRow>(
      `
        SELECT *
        FROM order_confirmations
        WHERE id = $1
        FOR UPDATE
      `,
      [input.confirmation_id]
    );

    const cfm = confirmationResult.rows[0];

    if (!cfm) {
      throw new DomainError(
        400,
        'CONFIRMATION_INVALID',
        'Confirmation ID not found. Please call preview_order first.'
      );
    }

    if (cfm.user_id !== auth.user.id) {
      throw new DomainError(
        403,
        'FORBIDDEN',
        'This confirmation ID does not belong to your account.'
      );
    }

    if (cfm.consumed_at) {
      throw new DomainError(
        409,
        'CONFIRMATION_USED',
        'This confirmation ID has already been used. Preview the order again to place a new order.'
      );
    }

    if (new Date(cfm.expires_at).getTime() <= Date.now()) {
      throw new DomainError(
        400,
        'CONFIRMATION_EXPIRED',
        'This order preview has expired or was invalidated by a change. Please call preview_order again.'
      );
    }

    if (cfm.high_value_required && !input.high_value_confirmed) {
      throw new DomainError(
        400,
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `Orders above ₹2,000 require an extra explicit confirmation step (total: ${formatRupees(cfm.total_paise)}).`
      );
    }

    if (cfm.cart_id !== confirmationCartId) {
      throw new DomainError(
        409,
        'CART_CHANGED',
        'Your cart has changed since preview. Please preview the order again.'
      );
    }

    const lockedCart = await client.query<{ version: number }>(
      'SELECT version FROM carts WHERE id = $1 AND user_id = $2',
      [cfm.cart_id, auth.user.id]
    );

    if (
      !lockedCart.rows[0] ||
      lockedCart.rows[0].version !== cfm.cart_version
    ) {
      throw new DomainError(
        409,
        'CART_CHANGED',
        'Your cart items changed after preview. Please generate a fresh order preview.'
      );
    }

    // Re-read dishes, restaurant, pricing and policy checks using the same
    // transaction client while the cart row remains locked.
    const liveCart = await viewCart(client, auth, cfm.address_id);

    if (!liveCart.restaurant || liveCart.items.length === 0 || !liveCart.eta) {
      throw new DomainError(
        400,
        'CART_CHANGED',
        'Your cart is empty or has changed since preview. Please preview again.'
      );
    }

    if (liveCart.violations.length > 0) {
      const first = liveCart.violations[0];
      throw new DomainError(400, first.code, first.message, {
        violations: liveCart.violations,
      });
    }

    if (liveCart.version !== cfm.cart_version) {
      throw new DomainError(
        409,
        'CART_CHANGED',
        'Your cart changed after preview. Please generate a fresh order preview.'
      );
    }

    const liveHash = createCartHash(auth, liveCart, cfm.address_id);

    if (
      liveHash !== cfm.cart_hash ||
      liveCart.pricing.total_paise !== cfm.total_paise
    ) {
      const code =
        liveCart.pricing.total_paise !== cfm.total_paise
          ? 'PRICE_CHANGED'
          : 'CART_CHANGED';

      throw new DomainError(
        409,
        code,
        'Cart items, prices, or profile rules changed after preview. Please generate a fresh preview_order.'
      );
    }

    const address =
      auth.addresses.find((a) => a.id === cfm.address_id) ??
      auth.defaultAddress;

    if (!address) {
      throw new DomainError(
        400,
        'BAD_REQUEST',
        'The delivery address is no longer available. Please select an address and preview again.'
      );
    }

    const now = new Date().toISOString();

    const consumeResult = await client.query(
      `
        UPDATE order_confirmations
        SET consumed_at = $1
        WHERE id = $2 AND consumed_at IS NULL
      `,
      [now, cfm.id]
    );

    if (consumeResult.rowCount !== 1) {
      throw new DomainError(
        409,
        'CONFIRMATION_USED',
        'Confirmation ID was already consumed.'
      );
    }

    const newOrderId = randomId('ord');

    await client.query(
      `
        INSERT INTO orders (
          id, user_id, restaurant_id, address_json, status,
          subtotal_paise, delivery_fee_paise, platform_fee_paise, tax_paise, total_paise,
          eta_min_minutes, eta_max_minutes, eta_basis, confirmation_id, idempotency_key,
          is_simulated, created_at, updated_at
        )
        VALUES (
          $1, $2, $3, $4, 'PLACED',
          $5, $6, $7, $8, $9,
          $10, $11, $12, $13, $14,
          TRUE, $15, $15
        )
      `,
      [
        newOrderId,
        auth.user.id,
        liveCart.restaurant.id,
        JSON.stringify({
          label: address.label ?? 'Home',
          line1: address.line1 ?? '',
          area: address.area ?? liveCart.restaurant.city,
          city: address.city ?? liveCart.restaurant.city,
          pincode: address.pincode ?? '',
        }),
        liveCart.pricing.subtotal_paise,
        liveCart.pricing.delivery_fee_paise,
        liveCart.pricing.platform_fee_paise,
        liveCart.pricing.tax_paise,
        liveCart.pricing.total_paise,
        cfm.eta_min_minutes,
        cfm.eta_max_minutes,
        cfm.eta_basis,
        cfm.id,
        input.idempotency_key ?? null,
        now,
      ]
    );

    for (const item of liveCart.items) {
      await client.query(
        `
          INSERT INTO order_items (
            id, order_id, dish_id, dish_name_snapshot, quantity,
            unit_price_paise, is_veg, is_jain_friendly
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [
          randomId('oi'),
          newOrderId,
          item.dish_id,
          item.dish_name,
          item.quantity,
          item.unit_price_paise,
          item.is_veg,
          item.is_jain_friendly,
        ]
      );
    }

    await client.query(
      `
        INSERT INTO order_status_events (
          id, order_id, previous_status, new_status, source, note, created_at
        )
        VALUES ($1, $2, NULL, 'PLACED', 'commerce_api', 'Order confirmed and placed', $3)
      `,
      [randomId('ose'), newOrderId, now]
    );

    await client.query(
      'DELETE FROM cart_items WHERE cart_id = $1',
      [liveCart.id]
    );

    await client.query(
      `
        UPDATE carts
        SET restaurant_id = NULL, version = version + 1, updated_at = $1
        WHERE id = $2
      `,
      [now, liveCart.id]
    );

    return newOrderId;
  });

  const order = await getOrderById(db, auth, orderId);
  orderEvents.emit(`order:${order.id}`, order);

  return order;
}

export async function getOrderById(
  db: Pool,
  auth: AuthContext,
  orderId: string
): Promise<OrderView> {
  const result = await db.query<RawOrderRow>(
    `
      SELECT
        o.*,
        r.name AS restaurant_name,
        r.image_url AS restaurant_image_url
      FROM orders o
      JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.id = $1
    `,
    [orderId]
  );

  const row = result.rows[0];

  if (!row) {
    throw new DomainError(
      404,
      'NOT_FOUND',
      `Order "${orderId}" was not found.`
    );
  }

  if (row.user_id !== auth.user.id) {
    throw new DomainError(
      403,
      'FORBIDDEN',
      'You do not have permission to view this order.'
    );
  }

  const itemResult = await db.query<{
    dish_id: string;
    dish_name_snapshot: string;
    quantity: number;
    unit_price_paise: number;
    is_veg: boolean;
    is_jain_friendly: boolean | null;
  }>(
    `
      SELECT
        dish_id, dish_name_snapshot, quantity, unit_price_paise,
        is_veg, is_jain_friendly
      FROM order_items
      WHERE order_id = $1
      ORDER BY id ASC
    `,
    [orderId]
  );

  const eventResult = await db.query<OrderStatusEvent>(
    `
      SELECT
        id, order_id, previous_status, new_status, source, note, created_at
      FROM order_status_events
      WHERE order_id = $1
      ORDER BY created_at ASC
    `,
    [orderId]
  );

  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    restaurant_image_url: row.restaurant_image_url,
    address: parseAddress(row.address_json),
    status: row.status,
    subtotal_paise: row.subtotal_paise,
    delivery_fee_paise: row.delivery_fee_paise,
    platform_fee_paise: row.platform_fee_paise,
    tax_paise: row.tax_paise,
    total_paise: row.total_paise,
    eta_min_minutes: row.eta_min_minutes,
    eta_max_minutes: row.eta_max_minutes,
    eta_basis: row.eta_basis,
    can_cancel: canCancelOrder(row.status),
    cancellation_reason: row.cancellation_reason,
    is_simulated: row.is_simulated,
    items: itemResult.rows.map((item) => ({
      dish_id: item.dish_id,
      dish_name: item.dish_name_snapshot,
      quantity: item.quantity,
      unit_price_paise: item.unit_price_paise,
      line_total_paise: item.unit_price_paise * item.quantity,
      is_veg: item.is_veg,
      is_jain_friendly: item.is_jain_friendly,
    })),
    history: eventResult.rows,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listUserOrders(
  db: Pool,
  auth: AuthContext
): Promise<OrderView[]> {
  const result = await db.query<{ id: string }>(
    `
      SELECT id
      FROM orders
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT 30
    `,
    [auth.user.id]
  );

  return Promise.all(
    result.rows.map((row) => getOrderById(db, auth, row.id))
  );
}

export async function cancelOrder(
  db: Pool,
  auth: AuthContext,
  orderId: string,
  reason?: string
): Promise<OrderView> {
  // Verify ownership before attempting the status transition.
  await getOrderById(db, auth, orderId);

  const changed = await transitionOrderStatus(
    db,
    orderId,
    'CANCELLED',
    'user_request',
    reason?.trim() || 'Cancelled by user'
  );

  if (!changed) {
    throw new DomainError(
      400,
      'CANCELLATION_NOT_ALLOWED',
      `Order "${orderId}" cannot be cancelled because its status no longer permits cancellation.`
    );
  }

  return getOrderById(db, auth, orderId);
}

export async function transitionOrderStatus(
  db: Pool,
  orderId: string,
  nextStatus: OrderStatus,
  source: string,
  note?: string
): Promise<boolean> {
  const now = new Date().toISOString();

  const changed = await runInTransaction(db, async (client: PoolClient) => {
    const result = await client.query<{
      user_id: string;
      status: OrderStatus;
    }>(
      'SELECT user_id, status FROM orders WHERE id = $1 FOR UPDATE',
      [orderId]
    );

    const row = result.rows[0];

    if (!row || !isValidTransition(row.status, nextStatus)) {
      return false;
    }

    if (nextStatus === 'CANCELLED' && !canCancelOrder(row.status)) {
      return false;
    }

    await client.query(
      `
        UPDATE orders
        SET
          status = $1,
          cancellation_reason = COALESCE($2, cancellation_reason),
          updated_at = $3
        WHERE id = $4
      `,
      [
        nextStatus,
        nextStatus === 'CANCELLED' ? note ?? 'Cancelled' : null,
        now,
        orderId,
      ]
    );

    await client.query(
      `
        INSERT INTO order_status_events (
          id, order_id, previous_status, new_status, source, note, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [
        randomId('ose'),
        orderId,
        row.status,
        nextStatus,
        source,
        note ?? null,
        now,
      ]
    );

    return true;
  });

  if (changed) {
    orderEvents.emit(`order:${orderId}`, {
      id: orderId,
      status: nextStatus,
      updated_at: now,
    });
  }

  return changed;
}
