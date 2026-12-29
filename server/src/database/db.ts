
import '../config.js';
import { Pool, type PoolClient } from 'pg';
import { safeErrorCode } from '../utils/errors.js';

let dbInstance: Pool | null = null;
let initialized = false;

function createPool(connectionString: string, max = 5): Pool {
  const pool = new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    allowExitOnIdle: true,
  });

  pool.on('error', (error) => {
    console.error('[database] Unexpected PostgreSQL pool error:', safeErrorCode(error));
  });

  return pool;
}

export function getDb(): Pool {
  if (dbInstance) {
    return dbInstance;
  }

  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw Object.assign(new Error('DATABASE_URL is missing.'), {
      code: 'DATABASE_URL_MISSING',
    });
  }

  dbInstance = createPool(connectionString);

  return dbInstance;
}

export async function initializeDatabase(db: Pool): Promise<void> {
  if (initialized) return;

  await applyMigrations(db);
  initialized = true;

  console.log('[database] PostgreSQL database initialized.');
}

export async function closeDb(): Promise<void> {
  if (dbInstance) {
    await dbInstance.end();
    dbInstance = null;
  }

  initialized = false;
}

export async function resetDbForTests(): Promise<Pool> {
  // Never fall back to DATABASE_URL. Tests must explicitly identify
  // a separate disposable database.
  const testDatabaseUrl = process.env.TEST_DATABASE_URL;

  if (!testDatabaseUrl) {
    throw new Error(
      'TEST_DATABASE_URL is required. Refusing to reset or initialize a database without an explicit test database URL.',
    );
  }

  if (testDatabaseUrl === process.env.DATABASE_URL) {
    throw new Error('TEST_DATABASE_URL must identify a separate disposable database.');
  }

  // Validate before closing or changing any existing database connection.
  await closeDb();

  dbInstance = createPool(testDatabaseUrl, 2);
  initialized = false;

  await initializeDatabase(dbInstance);

  return dbInstance;
}

export async function runInTransaction<T>(
  db: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const result = await fn(client);

    await client.query('COMMIT');

    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original transaction error.
    }

    throw error;
  } finally {
    client.release();
  }
}

export async function applyMigrations(db: Pool): Promise<void> {
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // Prevent multiple application instances from running migrations simultaneously.
    await client.query('SELECT pg_advisory_xact_lock($1)', [74281931]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        phone TEXT,
        password_hash TEXT NOT NULL,
        is_eval BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_profiles (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        city TEXT NOT NULL,
        diet TEXT CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
        allergens_json TEXT NOT NULL DEFAULT '[]',
        default_budget_paise INTEGER NOT NULL DEFAULT 50000,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT UNIQUE NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('session', 'eval')),
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS addresses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        line1 TEXT NOT NULL,
        area TEXT NOT NULL,
        city TEXT NOT NULL,
        pincode TEXT NOT NULL,
        latitude DOUBLE PRECISION NOT NULL,
        longitude DOUBLE PRECISION NOT NULL,
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS restaurants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        city TEXT NOT NULL,
        cuisines_json TEXT NOT NULL,
        address TEXT NOT NULL,
        latitude DOUBLE PRECISION NOT NULL,
        longitude DOUBLE PRECISION NOT NULL,
        rating DOUBLE PRECISION,
        rating_count INTEGER NOT NULL DEFAULT 0,
        is_open BOOLEAN NOT NULL DEFAULT TRUE,
        opens_at TEXT NOT NULL,
        closes_at TEXT NOT NULL,
        base_prep_minutes INTEGER NOT NULL,
        delivery_fee_base_paise INTEGER NOT NULL,
        min_order_paise INTEGER NOT NULL DEFAULT 0,
        is_pure_veg BOOLEAN NOT NULL DEFAULT FALSE,
        is_jain_available BOOLEAN NOT NULL DEFAULT FALSE,
        price_level INTEGER NOT NULL DEFAULT 2,
        image_url TEXT NOT NULL,
        source_metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dishes (
        id TEXT PRIMARY KEY,
        restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        category TEXT NOT NULL,
        price_paise INTEGER NOT NULL CHECK (price_paise > 0),
        is_veg BOOLEAN NOT NULL,
        contains_egg BOOLEAN NOT NULL DEFAULT FALSE,
        is_jain_friendly BOOLEAN,
        contains_onion_garlic BOOLEAN,
        spice_level TEXT NOT NULL CHECK (spice_level IN ('mild', 'medium', 'hot')),
        allergens_contains_json TEXT NOT NULL DEFAULT '[]',
        allergens_may_contain_json TEXT NOT NULL DEFAULT '[]',
        allergen_data_status TEXT NOT NULL CHECK (allergen_data_status IN ('verified', 'may_contain', 'unknown')),
        prep_time_minutes INTEGER NOT NULL,
        rating DOUBLE PRECISION,
        is_available BOOLEAN NOT NULL DEFAULT TRUE,
        is_popular BOOLEAN NOT NULL DEFAULT FALSE,
        image_url TEXT NOT NULL,
        ingredients_summary TEXT,
        source_metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS carts (
        id TEXT PRIMARY KEY,
        user_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
        version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cart_items (
        id TEXT PRIMARY KEY,
        cart_id TEXT NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
        dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
        quantity INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 20),
        unit_price_snapshot_paise INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (cart_id, dish_id)
      );

      CREATE TABLE IF NOT EXISTS order_confirmations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        cart_id TEXT NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
        cart_version INTEGER NOT NULL,
        cart_hash TEXT NOT NULL,
        address_id TEXT NOT NULL REFERENCES addresses(id),
        restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
        subtotal_paise INTEGER NOT NULL,
        delivery_fee_paise INTEGER NOT NULL,
        platform_fee_paise INTEGER NOT NULL,
        tax_paise INTEGER NOT NULL,
        total_paise INTEGER NOT NULL,
        eta_min_minutes INTEGER NOT NULL,
        eta_max_minutes INTEGER NOT NULL,
        eta_basis TEXT NOT NULL,
        high_value_required BOOLEAN NOT NULL DEFAULT FALSE,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
        address_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
        subtotal_paise INTEGER NOT NULL,
        delivery_fee_paise INTEGER NOT NULL,
        platform_fee_paise INTEGER NOT NULL,
        tax_paise INTEGER NOT NULL,
        total_paise INTEGER NOT NULL,
        eta_min_minutes INTEGER NOT NULL,
        eta_max_minutes INTEGER NOT NULL,
        eta_basis TEXT NOT NULL,
        confirmation_id TEXT UNIQUE NOT NULL REFERENCES order_confirmations(id),
        idempotency_key TEXT,
        cancellation_reason TEXT,
        is_simulated BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, idempotency_key)
      );

      CREATE TABLE IF NOT EXISTS order_items (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        dish_id TEXT NOT NULL,
        dish_name_snapshot TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        unit_price_paise INTEGER NOT NULL,
        is_veg BOOLEAN NOT NULL,
        is_jain_friendly BOOLEAN
      );

      CREATE TABLE IF NOT EXISTS order_status_events (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        previous_status TEXT,
        new_status TEXT NOT NULL,
        source TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS genie_conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'COLLECTING_INTENT',
        context_json TEXT NOT NULL DEFAULT '{}',
        pending_confirmation_id TEXT,
        pending_high_value_ack BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS genie_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES genie_conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        tool_trace_json TEXT NOT NULL DEFAULT '[]',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_restaurants_city_open
        ON restaurants(city, is_open);

      CREATE INDEX IF NOT EXISTS idx_dishes_restaurant
        ON dishes(restaurant_id, is_available);

      CREATE INDEX IF NOT EXISTS idx_orders_user_status
        ON orders(user_id, status);

      CREATE INDEX IF NOT EXISTS idx_auth_tokens_hash
        ON auth_tokens(token_hash);

      CREATE INDEX IF NOT EXISTS idx_genie_conv_user
        ON genie_conversations(user_id, updated_at);
    `);

    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original migration error.
    }

    throw error;
  } finally {
    client.release();
  }
}
