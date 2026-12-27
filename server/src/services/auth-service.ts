
import type { Pool, PoolClient } from 'pg';
import { CITY_DEFAULT_COORDS, SUPPORTED_CITIES, config, type SupportedCity } from '../config.js';
import { normalizeAllergenList } from '../policies/diet-allergen-policy.js';
import type { Address, AuthContext, DietType, User, UserProfile } from '../types.js';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  randomId,
  verifyPassword,
} from '../utils/crypto.js';
import { DomainError } from '../utils/errors.js';
import { runInTransaction } from '../database/db.js';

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

interface UserRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  is_eval: boolean;
  created_at: string;
  updated_at: string;
}

interface ProfileRow {
  user_id: string;
  city: string;
  diet: DietType | null;
  allergens_json: string;
  default_budget_paise: number;
  created_at: string;
  updated_at: string;
}

interface AddressRow {
  id: string;
  user_id: string;
  label: string;
  line1: string;
  area: string;
  city: string;
  pincode: string;
  latitude: number;
  longitude: number;
  is_default: boolean;
  created_at: string;
}

function parseAllergens(value: string | string[]): string[] {
  if (Array.isArray(value)) return value;

  try {
    return JSON.parse(value) as string[];
  } catch {
    return [];
  }
}

export function normalizeCity(rawCity: string): SupportedCity {
  const match = SUPPORTED_CITIES.find(
    (city) => city.toLowerCase() === rawCity.trim().toLowerCase(),
  );

  if (!match) {
    throw new DomainError(
      400,
      'BAD_REQUEST',
      `Unsupported city "${rawCity}". Supported cities: ${SUPPORTED_CITIES.join(', ')}.`,
    );
  }

  return match;
}

async function createBearerToken(
  db: Pool | PoolClient,
  userId: string,
  kind: 'session' | 'eval',
): Promise<string> {
  const rawToken = generateOpaqueToken();
  const tokenHash = hashToken(rawToken);

  const now = new Date();
  const expires = new Date(
    now.getTime() + config.tokenTtlHours * 3600 * 1000,
  );

  await db.query(
    `INSERT INTO auth_tokens
      (id, user_id, token_hash, kind, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      randomId('tok'),
      userId,
      tokenHash,
      kind,
      expires.toISOString(),
      now.toISOString(),
    ],
  );

  return rawToken;
}

export async function signupUser(
  db: Pool,
  input: SignupInput,
): Promise<{ token: string; auth: AuthContext }> {
  const email = input.email.trim().toLowerCase();
  const city = normalizeCity(input.city);

  const existing = await db.query(
    'SELECT id FROM users WHERE email = $1',
    [email],
  );

  if (existing.rows.length > 0) {
    throw new DomainError(
      409,
      'CONFLICT',
      'An account with this email already exists.',
    );
  }

  const now = new Date().toISOString();
  const userId = randomId('usr');
  const allergens = normalizeAllergenList(input.allergens ?? []);

  const budgetPaise = Math.max(
    5000,
    Math.min(
      2000000,
      Math.round((input.defaultBudgetRupees ?? 500) * 100),
    ),
  );

  const token = await runInTransaction(db, async (client) => {
    await client.query(
      `INSERT INTO users
        (id, name, email, phone, password_hash, is_eval, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7)`,
      [
        userId,
        input.name.trim(),
        email,
        input.phone?.trim() || null,
        hashPassword(input.password),
        now,
        now,
      ],
    );

    await client.query(
      `INSERT INTO user_profiles
        (user_id, city, diet, allergens_json, default_budget_paise, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userId,
        city,
        input.diet,
        JSON.stringify(allergens),
        budgetPaise,
        now,
        now,
      ],
    );

    const cityCoords = CITY_DEFAULT_COORDS[city];

    await client.query(
      `INSERT INTO addresses
        (id, user_id, label, line1, area, city, pincode,
         latitude, longitude, is_default, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10)`,
      [
        randomId('addr'),
        userId,
        input.address?.label?.trim() || 'Home',
        input.address?.line1?.trim() || `${city} Central`,
        input.address?.area?.trim() || 'City Centre',
        city,
        input.address?.pincode?.trim() || '500001',
        input.address?.latitude ?? cityCoords.lat,
        input.address?.longitude ?? cityCoords.lng,
        now,
      ],
    );

    return createBearerToken(client, userId, 'session');
  });

  return {
    token,
    auth: await loadAuthContextByUserId(db, userId),
  };
}

export async function loginUser(
  db: Pool,
  emailRaw: string,
  password: string,
): Promise<{ token: string; auth: AuthContext }> {
  const email = emailRaw.trim().toLowerCase();

  const result = await db.query<{
    id: string;
    password_hash: string;
  }>(
    'SELECT id, password_hash FROM users WHERE email = $1',
    [email],
  );

  const row = result.rows[0];

  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new DomainError(
      401,
      'UNAUTHORIZED',
      'Invalid email or password.',
    );
  }

  const token = await createBearerToken(db, row.id, 'session');

  return {
    token,
    auth: await loadAuthContextByUserId(db, row.id),
  };
}

/**
 * Creates a fresh isolated evaluation user, profile, default address,
 * and bearer token. NEVER logs the raw token.
 */
export async function createEvalToken(
  db: Pool,
  input: EvalTokenInput,
): Promise<{ token: string; userId: string }> {
  if (!config.allowEvalToken) {
    throw new DomainError(
      403,
      'EVAL_DISABLED',
      'Evaluation token endpoint is disabled in this environment.',
    );
  }

  const city = normalizeCity(input.city);
  const allergens = normalizeAllergenList(input.allergens);
  const budgetRupees = Math.round(input.budget);

  if (
    !Number.isFinite(budgetRupees) ||
    budgetRupees <= 0 ||
    budgetRupees > 100000
  ) {
    throw new DomainError(
      400,
      'BAD_REQUEST',
      'Budget must be a positive integer between 1 and 100000.',
    );
  }

  const now = new Date().toISOString();
  const userId = randomId('eval');
  const email = `${userId}@eval.twiggygenie.local`;

  const cityCoords = CITY_DEFAULT_COORDS[city];

  const offsets: Record<
    SupportedCity,
    { dLat: number; dLng: number; area: string }
  > = {
    Hyderabad: { dLat: -0.015, dLng: -0.04, area: 'Banjara Hills' },
    Bengaluru: { dLat: 0, dLng: 0.025, area: 'Indiranagar' },
    Mumbai: { dLat: -0.04, dLng: -0.03, area: 'Dadar' },
    Delhi: { dLat: 0.01, dLng: 0.01, area: 'Connaught Place' },
    Chennai: { dLat: -0.04, dLng: -0.03, area: 'T. Nagar' },
    Pune: { dLat: 0.015, dLng: 0.025, area: 'Koregaon Park' },
  };

  const offset = offsets[city];

  const token = await runInTransaction(db, async (client) => {
    await client.query(
      `INSERT INTO users
        (id, name, email, phone, password_hash, is_eval, created_at, updated_at)
       VALUES ($1, $2, $3, NULL, $4, TRUE, $5, $6)`,
      [
        userId,
        `Eval User (${city})`,
        email,
        hashPassword(randomId('pw')),
        now,
        now,
      ],
    );

    await client.query(
      `INSERT INTO user_profiles
        (user_id, city, diet, allergens_json, default_budget_paise, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userId,
        city,
        input.diet,
        JSON.stringify(allergens),
        budgetRupees * 100,
        now,
        now,
      ],
    );

    await client.query(
      `INSERT INTO addresses
        (id, user_id, label, line1, area, city, pincode,
         latitude, longitude, is_default, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10)`,
      [
        randomId('addr'),
        userId,
        'Eval Address',
        `100 Test Avenue, ${offset.area}`,
        offset.area,
        city,
        '500034',
        cityCoords.lat + offset.dLat,
        cityCoords.lng + offset.dLng,
        now,
      ],
    );

    return createBearerToken(client, userId, 'eval');
  });

  return { token, userId };
}

export async function authenticateBearerToken(
  db: Pool,
  rawToken: string | undefined | null,
): Promise<AuthContext> {
  if (
    !rawToken ||
    typeof rawToken !== 'string' ||
    rawToken.trim().length < 10
  ) {
    throw new DomainError(
      401,
      'UNAUTHORIZED',
      'Missing or malformed bearer token.',
    );
  }

  const tokenHash = hashToken(rawToken.trim());

  const result = await db.query<{
    user_id: string;
    expires_at: string;
    revoked_at: string | null;
  }>(
    `SELECT user_id, expires_at, revoked_at
     FROM auth_tokens
     WHERE token_hash = $1`,
    [tokenHash],
  );

  const token = result.rows[0];

  if (!token || token.revoked_at) {
    throw new DomainError(
      401,
      'UNAUTHORIZED',
      'Invalid or revoked bearer token.',
    );
  }

  if (new Date(token.expires_at).getTime() <= Date.now()) {
    throw new DomainError(
      401,
      'UNAUTHORIZED',
      'Bearer token has expired.',
    );
  }

  return loadAuthContextByUserId(db, token.user_id);
}

export async function revokeToken(
  db: Pool,
  rawToken: string,
): Promise<void> {
  const tokenHash = hashToken(rawToken.trim());

  await db.query(
    'UPDATE auth_tokens SET revoked_at = $1 WHERE token_hash = $2',
    [new Date().toISOString(), tokenHash],
  );
}

export async function loadAuthContextByUserId(
  db: Pool,
  userId: string,
): Promise<AuthContext> {
  const userResult = await db.query<UserRow>(
    `SELECT id, name, email, phone, is_eval, created_at, updated_at
     FROM users WHERE id = $1`,
    [userId],
  );

  const userRow = userResult.rows[0];

  if (!userRow) {
    throw new DomainError(
      401,
      'UNAUTHORIZED',
      'User not found.',
    );
  }

  const profileResult = await db.query<ProfileRow>(
    `SELECT user_id, city, diet, allergens_json,
            default_budget_paise, created_at, updated_at
     FROM user_profiles
     WHERE user_id = $1`,
    [userId],
  );

  const profileRow = profileResult.rows[0];

  if (!profileRow) {
    throw new DomainError(
      500,
      'BAD_REQUEST',
      'User profile is missing.',
    );
  }

  const addressResult = await db.query<AddressRow>(
    `SELECT id, user_id, label, line1, area, city, pincode,
            latitude, longitude, is_default, created_at
     FROM addresses
     WHERE user_id = $1
     ORDER BY is_default DESC, created_at ASC`,
    [userId],
  );

  const user: User = {
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    phone: userRow.phone,
    is_eval: userRow.is_eval,
    created_at: userRow.created_at,
    updated_at: userRow.updated_at,
  };

  const profile: UserProfile = {
    user_id: profileRow.user_id,
    city: profileRow.city,
    diet: profileRow.diet,
    allergens: parseAllergens(profileRow.allergens_json),
    default_budget_paise: Number(profileRow.default_budget_paise),
    created_at: profileRow.created_at,
    updated_at: profileRow.updated_at,
  };

  const addresses: Address[] = addressResult.rows.map((address) => ({
    ...address,
    latitude: Number(address.latitude),
    longitude: Number(address.longitude),
    is_default: address.is_default,
  }));

  return {
    user,
    profile,
    addresses,
    defaultAddress:
      addresses.find((address) => address.is_default) ??
      addresses[0] ??
      null,
  };
}

export async function updateProfile(
  db: Pool,
  userId: string,
  updates: {
    name?: string;
    city?: string;
    diet?: DietType | null;
    allergens?: string[];
    default_budget_paise?: number;
  },
): Promise<AuthContext> {
  const current = await loadAuthContextByUserId(db, userId);
  const now = new Date().toISOString();

  const nextCity =
    updates.city !== undefined
      ? normalizeCity(updates.city)
      : current.profile.city;

  const nextDiet =
    updates.diet !== undefined
      ? updates.diet
      : current.profile.diet;

  const nextAllergens =
    updates.allergens !== undefined
      ? normalizeAllergenList(updates.allergens)
      : current.profile.allergens;

  const nextBudget =
    updates.default_budget_paise !== undefined
      ? Math.max(
          5000,
          Math.min(2000000, Math.round(updates.default_budget_paise)),
        )
      : current.profile.default_budget_paise;

  await runInTransaction(db, async (client) => {
    if (updates.name !== undefined && updates.name.trim().length > 0) {
      await client.query(
        'UPDATE users SET name = $1, updated_at = $2 WHERE id = $3',
        [updates.name.trim(), now, userId],
      );
    }

    await client.query(
      `UPDATE user_profiles
       SET city = $1,
           diet = $2,
           allergens_json = $3,
           default_budget_paise = $4,
           updated_at = $5
       WHERE user_id = $6`,
      [
        nextCity,
        nextDiet,
        JSON.stringify(nextAllergens),
        nextBudget,
        now,
        userId,
      ],
    );

    // Invalidate pending confirmations after profile/safety preference changes.
    await client.query(
      `UPDATE order_confirmations
       SET expires_at = $1
       WHERE user_id = $2 AND consumed_at IS NULL`,
      [new Date(Date.now() - 1000).toISOString(), userId],
    );

    // Invalidate cached cart previews.
    await client.query(
      `UPDATE carts
       SET version = version + 1, updated_at = $1
       WHERE user_id = $2`,
      [now, userId],
    );
  });

  return loadAuthContextByUserId(db, userId);
}

export async function addAddress(
  db: Pool,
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
  },
): Promise<Address> {
  const city = normalizeCity(input.city);
  const coords = CITY_DEFAULT_COORDS[city];
  const id = randomId('addr');
  const now = new Date().toISOString();

  const address: Address = {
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

  await runInTransaction(db, async (client) => {
    if (input.is_default) {
      await client.query(
        'UPDATE addresses SET is_default = FALSE WHERE user_id = $1',
        [userId],
      );
    }

    await client.query(
      `INSERT INTO addresses
        (id, user_id, label, line1, area, city, pincode,
         latitude, longitude, is_default, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        address.id,
        address.user_id,
        address.label,
        address.line1,
        address.area,
        address.city,
        address.pincode,
        address.latitude,
        address.longitude,
        address.is_default,
        address.created_at,
      ],
    );
  });

  return address;
}
