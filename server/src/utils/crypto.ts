import crypto from 'node:crypto';

export function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function generateOpaqueToken(): string {
  return `tg_${crypto.randomBytes(24).toString('base64url')}`;
}

export function generateConfirmationId(): string {
  return `cfm_${crypto.randomBytes(16).toString('base64url')}`;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(hexKey, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function computeCartSnapshotHash(payload: {
  userId: string;
  cartId: string;
  cartVersion: number;
  restaurantId: string;
  addressId: string;
  totalPaise: number;
  items: Array<{ dish_id: string; quantity: number; unit_price_paise: number }>;
}): string {
  const sortedItems = [...payload.items].sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  const canonical = JSON.stringify({
    u: payload.userId,
    c: payload.cartId,
    v: payload.cartVersion,
    r: payload.restaurantId,
    a: payload.addressId,
    t: payload.totalPaise,
    i: sortedItems.map((item) => [item.dish_id, item.quantity, item.unit_price_paise]),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? `₹${rupees}` : `₹${rupees.toFixed(2)}`;
}
