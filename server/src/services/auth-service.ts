import type { DatabaseSync } from 'node:sqlite';
import { CITY_DEFAULT_COORDS, SUPPORTED_CITIES, config, type SupportedCity } from '../config.js';
import { normalizeAllergenList } from '../policies/diet-allergen-policy.js';
import type { Address, AuthContext, DietType, User, UserProfile } from '../types.js';
import { generateOpaqueToken, hashPassword, hashToken, randomId, verifyPassword } from '../utils/crypto.js';
import { DomainError } from '../utils/errors.js';

export interface SignupInput {
  name: string;
  email: string;
  phone?: string;
  password: string;
  city: string;
  diet: DietType | null;
  allergens?: string[];
  defaultBudgetRupees?: number;
  address?: {
    label?: string;
    line1: string;
    area: string;
    pincode: string;
    latitude?: number;
    longitude?: number;
  };
}

export interface EvalTokenInput {
  diet: DietType;
  allergens: string[];
  city: string;
  budget: number;
}

export function normalizeCity(rawCity: string): SupportedCity {
  const match = SUPPORTED_CITIES.find((c) => c.toLowerCase() === rawCity.trim().toLowerCase());
  if (!match) {
    throw new DomainError(
      400,
      'BAD_REQUEST',
      `Unsupported city "${rawCity}". Supported cities: ${SUPPORTED_CITIES.join(', ')}.`
    );
  }
  return match;
}

function createBearerToken(db: DatabaseSync, userId: string, kind: 'session' | 'eval'): string {
  const rawToken = generateOpaqueToken();
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + config.tokenTtlHours * 3600 * 1000);

  db.prepare(`
    INSERT INTO auth_tokens (id, user_id, token_hash, kind, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(randomId('tok'), userId, tokenHash, kind, expires.toISOString(), now.toISOString());

  return rawToken;
}

export function signupUser(db: DatabaseSync, input: SignupInput): { token: string; auth: AuthContext } {
  const email = input.email.trim().toLowerCase();
  const city = normalizeCity(input.city);
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
  if (existing) {
    throw new DomainError(409, 'CONFLICT', 'An account with this email already exists.');
  }

  const now = new Date().toISOString();
  const userId = randomId('usr');
  const allergens = normalizeAllergenList(input.allergens ?? []);
  const budgetPaise = Math.max(5000, Math.min(2000000, Math.round((input.defaultBudgetRupees ?? 500) * 100)));

  db.prepare(`
    INSERT INTO users (id, name, email, phone, password_hash, is_eval, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?)
  `).run(userId, input.name.trim(), email, input.phone?.trim() ?? null, hashPassword(input.password), now, now);

  db.prepare(`
    INSERT INTO user_profiles (user_id, city, diet, allergens_json, default_budget_paise, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, city, input.diet, JSON.stringify(allergens), budgetPaise, now, now);

  const cityCoords = CITY_DEFAULT_COORDS[city];
  db.prepare(`
    INSERT INTO addresses (id, user_id, label, line1, area, city, pincode, latitude, longitude, is_default, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    randomId('addr'),
    userId,
    input.address?.label?.trim() || 'Home',
    input.address?.line1?.trim() || `${city} Central`,
    input.address?.area?.trim() || 'City Centre',
    city,
    input.address?.pincode?.trim() || '500001',
    input.address?.latitude ?? cityCoords.lat,
    input.address?.longitude ?? cityCoords.lng,
    now
  );

  const token = createBearerToken(db, userId, 'session');
  return { token, auth: loadAuthContextByUserId(db, userId) };
}

export function loginUser(db: DatabaseSync, emailRaw: string, password: string): { token: string; auth: AuthContext } {
  const email = emailRaw.trim().toLowerCase();
  const row = db
    .prepare('SELECT id, password_hash FROM users WHERE email = ?')
    .get(email) as { id: string; password_hash: string } | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new DomainError(401, 'UNAUTHORIZED', 'Invalid email or password.');
  }

  const token = createBearerToken(db, row.id, 'session');
  return { token, auth: loadAuthContextByUserId(db, row.id) };
}

/**
 * Creates a fresh isolated evaluation user, profile, default address, and bearer token.
 * NEVER logs the raw token.
 */
export function createEvalToken(db: DatabaseSync, input: EvalTokenInput): { token: string; userId: string } {
  if (!config.allowEvalToken) {
    throw new DomainError(403, 'EVAL_DISABLED', 'Evaluation token endpoint is disabled in this environment.');
  }

  const city = normalizeCity(input.city);
  const allergens = normalizeAllergenList(input.allergens);
  const budgetRupees = Math.round(input.budget);
  if (!Number.isFinite(budgetRupees) || budgetRupees <= 0 || budgetRupees > 100000) {
    throw new DomainError(400, 'BAD_REQUEST', 'Budget must be a positive integer between 1 and 100000.');
  }

  const now = new Date().toISOString();
  const userId = randomId('eval');
  const email = `${userId}@eval.twiggygenie.local`;

  db.prepare(`
    INSERT INTO users (id, name, email, phone, password_hash, is_eval, created_at, updated_at)
    VALUES (?, ?, ?, NULL, ?, 1, ?, ?)
  `).run(userId, `Eval User (${city})`, email, hashPassword(randomId('pw')), now, now);

  db.prepare(`
    INSERT INTO user_profiles (user_id, city, diet, allergens_json, default_budget_paise, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, city, input.diet, JSON.stringify(allergens), budgetRupees * 100, now, now);

  const cityCoords = CITY_DEFAULT_COORDS[city];
  // Place address near central restaurants so ETA calculations reflect realistic city travel
  const offsets: Record<SupportedCity, { dLat: number; dLng: number; area: string }> = {
    Hyderabad: { dLat: -0.015, dLng: -0.04, area: 'Banjara Hills' },
    Bengaluru: { dLat: 0, dLng: 0.025, area: 'Indiranagar' },
    Mumbai: { dLat: -0.04, dLng: -0.03, area: 'Dadar' },
    Delhi: { dLat: 0.01, dLng: 0.01, area: 'Connaught Place' },
    Chennai: { dLat: -0.04, dLng: -0.03, area: 'T. Nagar' },
    Pune: { dLat: 0.015, dLng: 0.025, area: 'Koregaon Park' },
  };
  const offset = offsets[city];

  db.prepare(`
    INSERT INTO addresses (id, user_id, label, line1, area, city, pincode, latitude, longitude, is_default, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    randomId('addr'),
    userId,
    'Eval Address',
    `100 Test Avenue, ${offset.area}`,
    offset.area,
    city,
    '500034',
    cityCoords.lat + offset.dLat,
    cityCoords.lng + offset.dLng,
    now
  );

  const token = createBearerToken(db, userId, 'eval');
  return { token, userId };
}

export function authenticateBearerToken(db: DatabaseSync, rawToken: string | undefined | null): AuthContext {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.trim().length < 10) {
    throw new DomainError(401, 'UNAUTHORIZED', 'Missing or malformed bearer token.');
  }

  const tokenHash = hashToken(rawToken.trim());
  const tok = db
    .prepare('SELECT user_id, expires_at, revoked_at FROM auth_tokens WHERE token_hash = ?')
    .get(tokenHash) as { user_id: string; expires_at: string; revoked_at: string | null } | undefined;

  if (!tok || tok.revoked_at) {
    throw new DomainError(401, 'UNAUTHORIZED', 'Invalid or revoked bearer token.');
  }

  if (new Date(tok.expires_at).getTime() <= Date.now()) {
    throw new DomainError(401, 'UNAUTHORIZED', 'Bearer token has expired.');
  }

  return loadAuthContextByUserId(db, tok.user_id);
}

export function revokeToken(db: DatabaseSync, rawToken: string): void {
  const tokenHash = hashToken(rawToken.trim());
  db.prepare('UPDATE auth_tokens SET revoked_at = ? WHERE token_hash = ?').run(
    new Date().toISOString(),
    tokenHash
  );
}

export function loadAuthContextByUserId(db: DatabaseSync, userId: string): AuthContext {
  const userRow = db
    .prepare('SELECT id, name, email, phone, is_eval, created_at, updated_at FROM users WHERE id = ?')
    .get(userId) as
    | {
        id: string;
        name: string;
        email: string;
        phone: string | null;
        is_eval: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!userRow) {
    throw new DomainError(401, 'UNAUTHORIZED', 'User not found.');
  }

  const profileRow = db
    .prepare('SELECT user_id, city, diet, allergens_json, default_budget_paise, created_at, updated_at FROM user_profiles WHERE user_id = ?')
    .get(userId) as
    | {
        user_id: string;
        city: string;
        diet: DietType | null;
        allergens_json: string;
        default_budget_paise: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!profileRow) {
    throw new DomainError(500, 'BAD_REQUEST', 'User profile is missing.');
  }

  const addressRows = db
    .prepare('SELECT id, user_id, label, line1, area, city, pincode, latitude, longitude, is_default, created_at FROM addresses WHERE user_id = ? ORDER BY is_default DESC, created_at ASC')
    .all(userId) as Array<{
    id: string;
    user_id: string;
    label: string;
    line1: string;
    area: string;
    city: string;
    pincode: string;
    latitude: number;
    longitude: number;
    is_default: number;
    created_at: string;
  }>;

  const user: User = {
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    phone: userRow.phone,
    is_eval: Boolean(userRow.is_eval),
    created_at: userRow.created_at,
    updated_at: userRow.updated_at,
  };

  const profile: UserProfile = {
    user_id: profileRow.user_id,
    city: profileRow.city,
    diet: profileRow.diet,
    allergens: JSON.parse(profileRow.allergens_json) as string[],
    default_budget_paise: profileRow.default_budget_paise,
    created_at: profileRow.created_at,
    updated_at: profileRow.updated_at,
  };

  const addresses: Address[] = addressRows.map((a) => ({
    ...a,
    is_default: Boolean(a.is_default),
  }));

  return {
    user,
    profile,
    addresses,
    defaultAddress: addresses.find((a) => a.is_default) ?? addresses[0] ?? null,
  };
}

export function updateProfile(
  db: DatabaseSync,
  userId: string,
  updates: {
    name?: string;
    city?: string;
    diet?: DietType | null;
    allergens?: string[];
    default_budget_paise?: number;
  }
): AuthContext {
  const current = loadAuthContextByUserId(db, userId);
  const now = new Date().toISOString();

  if (updates.name !== undefined && updates.name.trim().length > 0) {
    db.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').run(
      updates.name.trim(),
      now,
      userId
    );
  }

  const nextCity = updates.city !== undefined ? normalizeCity(updates.city) : current.profile.city;
  const nextDiet = updates.diet !== undefined ? updates.diet : current.profile.diet;
  const nextAllergens =
    updates.allergens !== undefined ? normalizeAllergenList(updates.allergens) : current.profile.allergens;
  const nextBudget =
    updates.default_budget_paise !== undefined
      ? Math.max(5000, Math.min(2000000, Math.round(updates.default_budget_paise)))
      : current.profile.default_budget_paise;

  db.prepare(`
    UPDATE user_profiles
    SET city = ?, diet = ?, allergens_json = ?, default_budget_paise = ?, updated_at = ?
    WHERE user_id = ?
  `).run(nextCity, nextDiet, JSON.stringify(nextAllergens), nextBudget, now, userId);

  // Invalidate any pending unconsumed order confirmations whenever profile safety constraints change!
  db.prepare(`
    UPDATE order_confirmations
    SET expires_at = ?
    WHERE user_id = ? AND consumed_at IS NULL
  `).run(new Date(Date.now() - 1000).toISOString(), userId);

  // Bump cart version so cached previews are invalidated
  db.prepare('UPDATE carts SET version = version + 1, updated_at = ? WHERE user_id = ?').run(now, userId);

  return loadAuthContextByUserId(db, userId);
}

export function addAddress(
  db: DatabaseSync,
  userId: string,
  input: {
    label: string;
    line1: string;
    area: string;
    city: string;
    pincode: string;
    latitude?: number;
    longitude?: number;
    is_default?: boolean;
  }
): Address {
  const city = normalizeCity(input.city);
  const coords = CITY_DEFAULT_COORDS[city];
  const id = randomId('addr');
  const now = new Date().toISOString();

  if (input.is_default) {
    db.prepare('UPDATE addresses SET is_default = 0 WHERE user_id = ?').run(userId);
  }

  db.prepare(`
    INSERT INTO addresses (id, user_id, label, line1, area, city, pincode, latitude, longitude, is_default, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    input.label.trim() || 'Saved Address',
    input.line1.trim(),
    input.area.trim(),
    city,
    input.pincode.trim(),
    input.latitude ?? coords.lat,
    input.longitude ?? coords.lng,
    input.is_default ? 1 : 0,
    now
  );

  return {
    id,
    user_id: userId,
    label: input.label.trim() || 'Saved Address',
    line1: input.line1.trim(),
    area: input.area.trim(),
    city,
    pincode: input.pincode.trim(),
    latitude: input.latitude ?? coords.lat,
    longitude: input.longitude ?? coords.lng,
    is_default: Boolean(input.is_default),
    created_at: now,
  };
}
