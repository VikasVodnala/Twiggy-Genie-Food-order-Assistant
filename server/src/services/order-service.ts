import { EventEmitter } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { runInTransaction } from '../database/db.js';
import { HIGH_VALUE_THRESHOLD_PAISE } from '../policies/budget-eta-policy.js';
import { canCancelOrder, isValidTransition } from '../policies/sanitization-and-lifecycle.js';
import type { AuthContext, OrderPreview, OrderStatus, OrderStatusEvent, OrderView } from '../types.js';
import { computeCartSnapshotHash, formatRupees, generateConfirmationId, randomId } from '../utils/crypto.js';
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
  high_value_required: number;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

export function previewOrder(
  db: DatabaseSync,
  auth: AuthContext,
  options?: { address_id?: string; enforce_budget?: boolean }
): OrderPreview {
  const address = options?.address_id
    ? auth.addresses.find((a) => a.id === options.address_id)
    : auth.defaultAddress;

  if (!address) {
    throw new DomainError(400, 'BAD_REQUEST', 'A valid delivery address belonging to your account is required.');
  }

  const cart = viewCart(db, auth, address.id);
  if (!cart.id || !cart.restaurant || cart.items.length === 0 || !cart.eta) {
    throw new DomainError(400, 'BAD_REQUEST', 'Your cart is empty. Add items before previewing an order.');
  }

  if (cart.violations.length > 0) {
    const first = cart.violations[0];
    throw new DomainError(400, first.code, first.message, { violations: cart.violations });
  }

  if (options?.enforce_budget && !cart.pricing.within_budget) {
    throw new DomainError(
      400,
      'BUDGET_EXCEEDED',
      `Final payable total ${formatRupees(cart.pricing.total_paise)} (including fees & GST) exceeds your budget of ${formatRupees(cart.pricing.budget_paise ?? 0)}.`,
      { total_paise: cart.pricing.total_paise, budget_paise: cart.pricing.budget_paise }
    );
  }

  const confirmationId = generateConfirmationId();
  const cartHash = computeCartSnapshotHash({
    userId: auth.user.id,
    cartId: cart.id,
    cartVersion: cart.version,
    restaurantId: cart.restaurant.id,
    addressId: address.id,
    totalPaise: cart.pricing.total_paise,
    items: cart.items.map((item) => ({
      dish_id: item.dish_id,
      quantity: item.quantity,
      unit_price_paise: item.unit_price_paise,
    })),
  });

  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.confirmationTtlMinutes * 60 * 1000);
  const highValueRequired = cart.pricing.total_paise > HIGH_VALUE_THRESHOLD_PAISE;

  // Invalidate older unconsumed confirmations for this user's cart
  db.prepare(`
    UPDATE order_confirmations SET expires_at = ? WHERE cart_id = ? AND consumed_at IS NULL
  `).run(new Date(now.getTime() - 1000).toISOString(), cart.id);

  db.prepare(`
    INSERT INTO order_confirmations (
      id, user_id, cart_id, cart_version, cart_hash, address_id, restaurant_id,
      subtotal_paise, delivery_fee_paise, platform_fee_paise, tax_paise, total_paise,
      eta_min_minutes, eta_max_minutes, eta_basis, high_value_required, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
    highValueRequired ? 1 : 0,
    expiresAt.toISOString(),
    now.toISOString()
  );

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
      `High-value order (> ₹2,000): an additional explicit confirmation is required before placement.`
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
 * Atomic transactional order placement.
 * Requires valid, unexpired, unused, user-owned confirmation ID matching current cart snapshot.
 */
export function placeOrder(
  db: DatabaseSync,
  auth: AuthContext,
  input: {
    confirmation_id: string;
    idempotency_key?: string;
    high_value_confirmed?: boolean;
  }
): OrderView {
  if (!input.confirmation_id || typeof input.confirmation_id !== 'string') {
    throw new DomainError(400, 'CONFIRMATION_INVALID', 'A valid confirmation_id from preview_order is required.');
  }

  // Idempotency shortcut: return existing order if same user retries with same idempotency key
  if (input.idempotency_key) {
    const existingByKey = db
      .prepare('SELECT id FROM orders WHERE user_id = ? AND idempotency_key = ?')
      .get(auth.user.id, input.idempotency_key) as { id: string } | undefined;
    if (existingByKey) {
      return getOrderById(db, auth, existingByKey.id);
    }
  }

  const orderId = runInTransaction(db, () => {
    const cfm = db
      .prepare('SELECT * FROM order_confirmations WHERE id = ?')
      .get(input.confirmation_id) as RawConfirmationRow | undefined;

    if (!cfm) {
      throw new DomainError(400, 'CONFIRMATION_INVALID', 'Confirmation ID not found. Please call preview_order first.');
    }

    if (cfm.user_id !== auth.user.id) {
      throw new DomainError(403, 'FORBIDDEN', 'This confirmation ID does not belong to your account.');
    }

    if (cfm.consumed_at) {
      // Check if an order was already created with this confirmation for idempotency safety
      throw new DomainError(409, 'CONFIRMATION_USED', 'This confirmation ID has already been used. Preview the order again to place a new order.');
    }

    if (new Date(cfm.expires_at).getTime() <= Date.now()) {
      throw new DomainError(400, 'CONFIRMATION_EXPIRED', 'This order preview has expired or was invalidated by a change. Please call preview_order again.');
    }

    if (cfm.high_value_required && !input.high_value_confirmed) {
      throw new DomainError(
        400,
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `Orders above ₹2,000 require an extra explicit confirmation step (total: ${formatRupees(cfm.total_paise)}).`
      );
    }

    // Revalidate live cart, restaurant status, availability, prices, diet, allergens!
    const liveCart = viewCart(db, auth, cfm.address_id);
    if (!liveCart.id || !liveCart.restaurant || liveCart.items.length === 0) {
      throw new DomainError(400, 'CART_CHANGED', 'Your cart is empty or has changed since preview. Please preview again.');
    }

    if (liveCart.violations.length > 0) {
      const first = liveCart.violations[0];
      throw new DomainError(400, first.code, first.message, { violations: liveCart.violations });
    }

    const liveHash = computeCartSnapshotHash({
      userId: auth.user.id,
      cartId: liveCart.id,
      cartVersion: liveCart.version,
      restaurantId: liveCart.restaurant.id,
      addressId: cfm.address_id,
      totalPaise: liveCart.pricing.total_paise,
      items: liveCart.items.map((item) => ({
        dish_id: item.dish_id,
        quantity: item.quantity,
        unit_price_paise: item.unit_price_paise,
      })),
    });

    if (liveHash !== cfm.cart_hash || liveCart.pricing.total_paise !== cfm.total_paise) {
      const code = liveCart.pricing.total_paise !== cfm.total_paise ? 'PRICE_CHANGED' : 'CART_CHANGED';
      throw new DomainError(
        409,
        code,
        'Cart items, prices, or profile rules changed after preview. Please generate a fresh preview_order.'
      );
    }

    const now = new Date().toISOString();
    const consumeResult = db
      .prepare('UPDATE order_confirmations SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
      .run(now, cfm.id);

    if (consumeResult.changes !== 1) {
      throw new DomainError(409, 'CONFIRMATION_USED', 'Confirmation ID was already consumed.');
    }

    const address = auth.addresses.find((a) => a.id === cfm.address_id) ?? auth.defaultAddress;
    const newOrderId = randomId('ord');

    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, address_json, status,
        subtotal_paise, delivery_fee_paise, platform_fee_paise, tax_paise, total_paise,
        eta_min_minutes, eta_max_minutes, eta_basis, confirmation_id, idempotency_key,
        is_simulated, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      newOrderId,
      auth.user.id,
      liveCart.restaurant.id,
      JSON.stringify({
        label: address?.label ?? 'Home',
        line1: address?.line1 ?? '',
        area: address?.area ?? liveCart.restaurant.city,
        city: address?.city ?? liveCart.restaurant.city,
        pincode: address?.pincode ?? '',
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
      now
    );

    const insertItem = db.prepare(`
      INSERT INTO order_items (id, order_id, dish_id, dish_name_snapshot, quantity, unit_price_paise, is_veg, is_jain_friendly)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of liveCart.items) {
      insertItem.run(
        randomId('oi'),
        newOrderId,
        item.dish_id,
        item.dish_name,
        item.quantity,
        item.unit_price_paise,
        item.is_veg ? 1 : 0,
        item.is_jain_friendly === null ? null : item.is_jain_friendly ? 1 : 0
      );
    }

    db.prepare(`
      INSERT INTO order_status_events (id, order_id, previous_status, new_status, source, note, created_at)
      VALUES (?, ?, NULL, 'PLACED', 'commerce_api', 'Order confirmed and placed', ?)
    `).run(randomId('ose'), newOrderId, now);

    // Empty cart after successful order
    db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(liveCart.id);
    db.prepare('UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ? WHERE id = ?').run(
      now,
      liveCart.id
    );

    return newOrderId;
  });

  const order = getOrderById(db, auth, orderId);
  orderEvents.emit(`order:${order.id}`, order);
  return order;
}

export function getOrderById(db: DatabaseSync, auth: AuthContext, orderId: string): OrderView {
  const row = db
    .prepare(`
      SELECT o.*, r.name AS restaurant_name, r.image_url AS restaurant_image_url
      FROM orders o
      JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.id = ?
    `)
    .get(orderId) as
    | {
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
        is_simulated: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    throw new DomainError(404, 'NOT_FOUND', `Order "${orderId}" was not found.`);
  }
  if (row.user_id !== auth.user.id) {
    throw new DomainError(403, 'FORBIDDEN', 'You do not have permission to view this order.');
  }

  const itemRows = db
    .prepare('SELECT dish_id, dish_name_snapshot, quantity, unit_price_paise, is_veg, is_jain_friendly FROM order_items WHERE order_id = ?')
    .all(orderId) as Array<{
    dish_id: string;
    dish_name_snapshot: string;
    quantity: number;
    unit_price_paise: number;
    is_veg: number;
    is_jain_friendly: number | null;
  }>;

  const eventRows = db
    .prepare('SELECT id, order_id, previous_status, new_status, source, note, created_at FROM order_status_events WHERE order_id = ? ORDER BY created_at ASC')
    .all(orderId) as unknown as OrderStatusEvent[];

  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    restaurant_image_url: row.restaurant_image_url,
    address: JSON.parse(row.address_json),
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
    is_simulated: Boolean(row.is_simulated),
    items: itemRows.map((i) => ({
      dish_id: i.dish_id,
      dish_name: i.dish_name_snapshot,
      quantity: i.quantity,
      unit_price_paise: i.unit_price_paise,
      line_total_paise: i.unit_price_paise * i.quantity,
      is_veg: Boolean(i.is_veg),
      is_jain_friendly: i.is_jain_friendly === null ? null : Boolean(i.is_jain_friendly),
    })),
    history: eventRows,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function listUserOrders(db: DatabaseSync, auth: AuthContext): OrderView[] {
  const rows = db
    .prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(auth.user.id) as Array<{ id: string }>;
  return rows.map((r) => getOrderById(db, auth, r.id));
}

export function cancelOrder(
  db: DatabaseSync,
  auth: AuthContext,
  orderId: string,
  reason?: string
): OrderView {
  const current = getOrderById(db, auth, orderId);
  if (!canCancelOrder(current.status)) {
    throw new DomainError(
      400,
      'CANCELLATION_NOT_ALLOWED',
      `Order "${orderId}" cannot be cancelled because it is already in "${current.status}" status. Cancellation is allowed only during PLACED or ACCEPTED states.`
    );
  }

  transitionOrderStatus(db, orderId, 'CANCELLED', 'user_request', reason?.trim() || 'Cancelled by user');
  return getOrderById(db, auth, orderId);
}

export function transitionOrderStatus(
  db: DatabaseSync,
  orderId: string,
  nextStatus: OrderStatus,
  source: string,
  note?: string
): boolean {
  const row = db
    .prepare('SELECT user_id, status FROM orders WHERE id = ?')
    .get(orderId) as { user_id: string; status: OrderStatus } | undefined;
  if (!row) return false;
  if (!isValidTransition(row.status, nextStatus)) return false;

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE orders
    SET status = ?, cancellation_reason = COALESCE(?, cancellation_reason), updated_at = ?
    WHERE id = ?
  `).run(nextStatus, nextStatus === 'CANCELLED' ? note ?? 'Cancelled' : null, now, orderId);

  db.prepare(`
    INSERT INTO order_status_events (id, order_id, previous_status, new_status, source, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(randomId('ose'), orderId, row.status, nextStatus, source, note ?? null, now);

  orderEvents.emit(`order:${orderId}`, { id: orderId, status: nextStatus, updated_at: now });
  return true;
}
