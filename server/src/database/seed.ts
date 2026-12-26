import type { DatabaseSync } from 'node:sqlite';
import { CITY_DEFAULT_COORDS } from '../config.js';
import { hashPassword, randomId } from '../utils/crypto.js';
import { SEED_DISHES, SEED_RESTAURANTS } from './seed-data.js';

export function seedDatabase(db: DatabaseSync): { restaurants: number; dishes: number; demoUserCreated: boolean } {
  const now = new Date().toISOString();

  const insertRestaurant = db.prepare(`
    INSERT INTO restaurants (
      id, name, description, city, cuisines_json, address, latitude, longitude,
      rating, rating_count, is_open, opens_at, closes_at, base_prep_minutes,
      delivery_fee_base_paise, min_order_paise, is_pure_veg, is_jain_available,
      price_level, image_url, source_metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      description = excluded.description,
      city = excluded.city,
      cuisines_json = excluded.cuisines_json,
      address = excluded.address,
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      rating = excluded.rating,
      rating_count = excluded.rating_count,
      is_open = excluded.is_open,
      opens_at = excluded.opens_at,
      closes_at = excluded.closes_at,
      base_prep_minutes = excluded.base_prep_minutes,
      delivery_fee_base_paise = excluded.delivery_fee_base_paise,
      min_order_paise = excluded.min_order_paise,
      is_pure_veg = excluded.is_pure_veg,
      is_jain_available = excluded.is_jain_available,
      price_level = excluded.price_level,
      image_url = excluded.image_url
  `);

  for (const r of SEED_RESTAURANTS) {
    insertRestaurant.run(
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
      r.is_open ? 1 : 0,
      r.opens_at,
      r.closes_at,
      r.base_prep_minutes,
      r.delivery_fee_base_paise,
      r.min_order_paise,
      r.is_pure_veg ? 1 : 0,
      r.is_jain_available ? 1 : 0,
      r.price_level,
      r.image_url,
      JSON.stringify({ source: 'twiggy-genie-curated-seed-v1' }),
      now
    );
  }

  const insertDish = db.prepare(`
    INSERT INTO dishes (
      id, restaurant_id, name, description, category, price_paise,
      is_veg, contains_egg, is_jain_friendly, contains_onion_garlic,
      spice_level, allergens_contains_json, allergens_may_contain_json,
      allergen_data_status, prep_time_minutes, rating, is_available,
      is_popular, image_url, ingredients_summary, source_metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      description = excluded.description,
      category = excluded.category,
      price_paise = excluded.price_paise,
      is_veg = excluded.is_veg,
      contains_egg = excluded.contains_egg,
      is_jain_friendly = excluded.is_jain_friendly,
      contains_onion_garlic = excluded.contains_onion_garlic,
      spice_level = excluded.spice_level,
      allergens_contains_json = excluded.allergens_contains_json,
      allergens_may_contain_json = excluded.allergens_may_contain_json,
      allergen_data_status = excluded.allergen_data_status,
      prep_time_minutes = excluded.prep_time_minutes,
      rating = excluded.rating,
      is_available = excluded.is_available,
      is_popular = excluded.is_popular,
      image_url = excluded.image_url,
      ingredients_summary = excluded.ingredients_summary
  `);

  for (const d of SEED_DISHES) {
    insertDish.run(
      d.id,
      d.restaurant_id,
      d.name,
      d.description,
      d.category,
      d.price_paise,
      d.is_veg ? 1 : 0,
      d.contains_egg ? 1 : 0,
      d.is_jain_friendly === null ? null : d.is_jain_friendly ? 1 : 0,
      d.contains_onion_garlic === null ? null : d.contains_onion_garlic ? 1 : 0,
      d.spice_level,
      JSON.stringify(d.allergens_contains),
      JSON.stringify(d.allergens_may_contain),
      d.allergen_data_status,
      d.prep_time_minutes,
      d.rating,
      d.is_available ? 1 : 0,
      d.is_popular ? 1 : 0,
      d.image_url,
      d.ingredients_summary,
      JSON.stringify({ source: 'twiggy-genie-curated-seed-v1' }),
      now
    );
  }

  // Create a friendly demo account for quick UI walkthrough (standard login flow)
  let demoUserCreated = false;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@twiggygenie.app') as
    | { id: string }
    | undefined;
  if (!existing) {
    const userId = 'usr_demo_aarav';
    db.prepare(`
      INSERT INTO users (id, name, email, phone, password_hash, is_eval, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      userId,
      'Aarav Sharma',
      'demo@twiggygenie.app',
      '+91 98765 43210',
      hashPassword('twiggy1234'),
      now,
      now
    );

    db.prepare(`
      INSERT INTO user_profiles (user_id, city, diet, allergens_json, default_budget_paise, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(userId, 'Hyderabad', 'veg', JSON.stringify(['peanut']), 35000, now, now);

    const hyd = CITY_DEFAULT_COORDS.Hyderabad;
    db.prepare(`
      INSERT INTO addresses (id, user_id, label, line1, area, city, pincode, latitude, longitude, is_default, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      randomId('addr'),
      userId,
      'Home',
      'Flat 402, Lotus Residency, Road No. 10',
      'Banjara Hills',
      'Hyderabad',
      '500034',
      hyd.lat - 0.015,
      hyd.lng - 0.04,
      now
    );

    db.prepare(`
      INSERT INTO addresses (id, user_id, label, line1, area, city, pincode, latitude, longitude, is_default, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      randomId('addr'),
      userId,
      'Work',
      'Tower B, Cyber Gateway, Hitech City',
      'Madhapur',
      'Hyderabad',
      '500081',
      17.4485,
      78.382,
      now
    );

    demoUserCreated = true;
  }

  return {
    restaurants: SEED_RESTAURANTS.length,
    dishes: SEED_DISHES.length,
    demoUserCreated,
  };
}
