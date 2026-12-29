
import type { Pool, PoolClient } from 'pg';
import { runInTransaction } from './db.js';
import { CITY_DEFAULT_COORDS } from '../config.js';
import { hashPassword, randomId } from '../utils/crypto.js';
import { SEED_DISHES, SEED_RESTAURANTS } from './seed-data.js';

interface SeedResult {
  restaurants: number;
  dishes: number;
  demoUserCreated: boolean;
}

const SEED_LOCK = 74281932;

/** Explicit seed command; updates the curated fixture IDs atomically. */
export function seedDatabase(db: Pool): Promise<SeedResult> {
  return runInTransaction(db, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [SEED_LOCK]);
    return seedWithClient(client);
  });
}

/** Cold starts in different runtimes must not both seed, or see half a seed. */
export function seedDatabaseIfEmpty(db: Pool): Promise<SeedResult | null> {
  return runInTransaction(db, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [SEED_LOCK]);
    const result = await client.query<{ is_empty: boolean }>(
      'SELECT NOT EXISTS (SELECT 1 FROM restaurants) AS is_empty'
    );
    return result.rows[0]?.is_empty ? seedWithClient(client) : null;
  });
}

async function seedWithClient(client: PoolClient): Promise<SeedResult> {
  const now = new Date().toISOString();

  const insertRestaurant = `
    INSERT INTO restaurants (
      id, name, description, city, cuisines_json, address, latitude, longitude,
      rating, rating_count, is_open, opens_at, closes_at, base_prep_minutes,
      delivery_fee_base_paise, min_order_paise, is_pure_veg, is_jain_available,
      price_level, image_url, source_metadata_json, created_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
      $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22
    )
    ON CONFLICT(id) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      city = EXCLUDED.city,
      cuisines_json = EXCLUDED.cuisines_json,
      address = EXCLUDED.address,
      latitude = EXCLUDED.latitude,
      longitude = EXCLUDED.longitude,
      rating = EXCLUDED.rating,
      rating_count = EXCLUDED.rating_count,
      is_open = EXCLUDED.is_open,
      opens_at = EXCLUDED.opens_at,
      closes_at = EXCLUDED.closes_at,
      base_prep_minutes = EXCLUDED.base_prep_minutes,
      delivery_fee_base_paise = EXCLUDED.delivery_fee_base_paise,
      min_order_paise = EXCLUDED.min_order_paise,
      is_pure_veg = EXCLUDED.is_pure_veg,
      is_jain_available = EXCLUDED.is_jain_available,
      price_level = EXCLUDED.price_level,
      image_url = EXCLUDED.image_url
  `;

  for (const r of SEED_RESTAURANTS) {
    await client.query(insertRestaurant, [
      r.id,
      r.name,
      r.description,
      r.city,
      JSON.stringify(r.cuisines),
      r.address,
      r.latitude,
      r.longitude,
      r.rating,
      r.rating_count,
      r.is_open,
      r.opens_at,
      r.closes_at,
      r.base_prep_minutes,
      r.delivery_fee_base_paise,
      r.min_order_paise,
      r.is_pure_veg,
      r.is_jain_available,
      r.price_level,
      r.image_url,
      JSON.stringify({ source: 'twiggy-genie-curated-seed-v1' }),
      now,
    ]);
  }

  const insertDish = `
    INSERT INTO dishes (
      id, restaurant_id, name, description, category, price_paise,
      is_veg, contains_egg, is_jain_friendly, contains_onion_garlic,
      spice_level, allergens_contains_json, allergens_may_contain_json,
      allergen_data_status, prep_time_minutes, rating, is_available,
      is_popular, image_url, ingredients_summary, source_metadata_json, created_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
      $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22
    )
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = EXCLUDED.restaurant_id,
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      category = EXCLUDED.category,
      price_paise = EXCLUDED.price_paise,
      is_veg = EXCLUDED.is_veg,
      contains_egg = EXCLUDED.contains_egg,
      is_jain_friendly = EXCLUDED.is_jain_friendly,
      contains_onion_garlic = EXCLUDED.contains_onion_garlic,
      spice_level = EXCLUDED.spice_level,
      allergens_contains_json = EXCLUDED.allergens_contains_json,
      allergens_may_contain_json = EXCLUDED.allergens_may_contain_json,
      allergen_data_status = EXCLUDED.allergen_data_status,
      prep_time_minutes = EXCLUDED.prep_time_minutes,
      rating = EXCLUDED.rating,
      is_available = EXCLUDED.is_available,
      is_popular = EXCLUDED.is_popular,
      image_url = EXCLUDED.image_url,
      ingredients_summary = EXCLUDED.ingredients_summary
  `;

  for (const d of SEED_DISHES) {
    await client.query(insertDish, [
      d.id,
      d.restaurant_id,
      d.name,
      d.description,
      d.category,
      d.price_paise,
      d.is_veg,
      d.contains_egg,
      d.is_jain_friendly,
      d.contains_onion_garlic,
      d.spice_level,
      JSON.stringify(d.allergens_contains),
      JSON.stringify(d.allergens_may_contain),
      d.allergen_data_status,
      d.prep_time_minutes,
      d.rating,
      d.is_available,
      d.is_popular,
      d.image_url,
      d.ingredients_summary,
      JSON.stringify({ source: 'twiggy-genie-curated-seed-v1' }),
      now,
    ]);
  }

  // Create the demo account only if it does not already exist.
  let demoUserCreated = false;

  const existing = await client.query<{ id: string }>(
    'SELECT id FROM users WHERE email = $1 LIMIT 1',
    ['demo@twiggygenie.app']
  );

  if (existing.rowCount === 0) {
    const userId = 'usr_demo_aarav';
    const hyd = CITY_DEFAULT_COORDS.Hyderabad;

    const inserted = await client.query(
      `
        INSERT INTO users (
          id, name, email, phone, password_hash,
          is_eval, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7)
        ON CONFLICT(email) DO NOTHING
      `,
      [
        userId,
        'Aarav Sharma',
        'demo@twiggygenie.app',
        '+91 98765 43210',
        hashPassword('twiggy1234'),
        now,
        now,
      ]
    );

    if (inserted.rowCount === 1) {
      await client.query(
        `
          INSERT INTO user_profiles (
            user_id, city, diet, allergens_json,
            default_budget_paise, created_at, updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          ON CONFLICT(user_id) DO NOTHING
        `,
        [
          userId,
          'Hyderabad',
          'veg',
          JSON.stringify(['peanut']),
          35000,
          now,
          now,
        ]
      );

      await client.query(
        `
          INSERT INTO addresses (
            id, user_id, label, line1, area, city, pincode,
            latitude, longitude, is_default, created_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10)
        `,
        [
          randomId('addr'),
          userId,
          'Home',
          'Flat 402, Lotus Residency, Road No. 10',
          'Banjara Hills',
          'Hyderabad',
          '500034',
          hyd.lat - 0.015,
          hyd.lng - 0.04,
          now,
        ]
      );

      await client.query(
        `
          INSERT INTO addresses (
            id, user_id, label, line1, area, city, pincode,
            latitude, longitude, is_default, created_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, $10)
        `,
        [
          randomId('addr'),
          userId,
          'Work',
          'Tower B, Cyber Gateway, Hitech City',
          'Madhapur',
          'Hyderabad',
          '500081',
          17.4485,
          78.382,
          now,
        ]
      );

      demoUserCreated = true;
    }
  }

  return {
    restaurants: SEED_RESTAURANTS.length,
    dishes: SEED_DISHES.length,
    demoUserCreated,
  };
}
