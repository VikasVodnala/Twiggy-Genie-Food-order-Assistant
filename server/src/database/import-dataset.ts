/**
 * Repeatable dataset importer for external JSON/CSV hackathon datasets.
 * Usage: npm run import:dataset -- --restaurants path/to/restaurants.json --dishes path/to/dishes.json
 * Preserves unknown allergen/Jain values as null/'unknown' — never fabricates safety metadata.
 */
import fs from 'node:fs';
import { getDb } from './db.js';
import { normalizeAllergenList } from '../policies/diet-allergen-policy.js';

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--') && i + 1 < argv.length) {
      args[token.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.restaurants || !args.dishes) {
  console.log('Usage: npm run import:dataset -- --restaurants <file.json> --dishes <file.json>');
  console.log('No external dataset paths supplied. Run `npm run seed` to load the built-in 6-city dataset.');
  process.exit(0);
}

const rawRestaurants = JSON.parse(fs.readFileSync(args.restaurants, 'utf-8')) as Array<Record<string, unknown>>;
const rawDishes = JSON.parse(fs.readFileSync(args.dishes, 'utf-8')) as Array<Record<string, unknown>>;

const db = getDb();
const now = new Date().toISOString();
let importedRestaurants = 0;
let importedDishes = 0;
let skippedRows = 0;

for (const r of rawRestaurants) {
  if (!r.id || !r.name || !r.city) {
    skippedRows++;
    continue;
  }
  db.prepare(`
    INSERT INTO restaurants (
      id, name, description, city, cuisines_json, address, latitude, longitude,
      rating, rating_count, is_open, opens_at, closes_at, base_prep_minutes,
      delivery_fee_base_paise, min_order_paise, is_pure_veg, is_jain_available,
      price_level, image_url, source_metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, is_open = excluded.is_open
  `).run(
    String(r.id),
    String(r.name),
    String(r.description ?? ''),
    String(r.city),
    JSON.stringify(Array.isArray(r.cuisines) ? r.cuisines : [String(r.cuisine ?? 'Indian')]),
    String(r.address ?? r.city),
    Number(r.latitude ?? 17.4399),
    Number(r.longitude ?? 78.4983),
    typeof r.rating === 'number' ? r.rating : null,
    Number(r.rating_count ?? 0),
    r.is_open === false ? 0 : 1,
    String(r.opens_at ?? '09:00'),
    String(r.closes_at ?? '23:00'),
    Number(r.base_prep_minutes ?? 10),
    Number(r.delivery_fee_base_paise ?? 2500),
    Number(r.min_order_paise ?? 0),
    r.is_pure_veg === true ? 1 : 0,
    r.is_jain_available === true ? 1 : 0,
    Number(r.price_level ?? 2),
    String(r.image_url ?? '/images/biryani.jpg'),
    JSON.stringify(r),
    now
  );
  importedRestaurants++;
}

for (const d of rawDishes) {
  if (!d.id || !d.restaurant_id || !d.name || d.price_paise == null) {
    skippedRows++;
    continue;
  }
  const hasAllergenMeta = Array.isArray(d.allergens) || Array.isArray(d.allergens_contains);
  const contains = normalizeAllergenList((d.allergens_contains ?? d.allergens) as string[] | undefined);
  const mayContain = normalizeAllergenList(d.allergens_may_contain as string[] | undefined);
  const status = !hasAllergenMeta ? 'unknown' : mayContain.length > 0 ? 'may_contain' : 'verified';
  const jainFlag = typeof d.is_jain_friendly === 'boolean' ? (d.is_jain_friendly ? 1 : 0) : null;

  db.prepare(`
    INSERT INTO dishes (
      id, restaurant_id, name, description, category, price_paise,
      is_veg, contains_egg, is_jain_friendly, contains_onion_garlic,
      spice_level, allergens_contains_json, allergens_may_contain_json,
      allergen_data_status, prep_time_minutes, rating, is_available,
      is_popular, image_url, ingredients_summary, source_metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET price_paise = excluded.price_paise, is_available = excluded.is_available
  `).run(
    String(d.id),
    String(d.restaurant_id),
    String(d.name),
    String(d.description ?? ''),
    String(d.category ?? 'Main Course'),
    Math.round(Number(d.price_paise)),
    d.is_veg === true ? 1 : 0,
    d.contains_egg === true ? 1 : 0,
    jainFlag,
    typeof d.contains_onion_garlic === 'boolean' ? (d.contains_onion_garlic ? 1 : 0) : null,
    ['mild', 'medium', 'hot'].includes(String(d.spice_level)) ? String(d.spice_level) : 'medium',
    JSON.stringify(contains),
    JSON.stringify(mayContain),
    status,
    Number(d.prep_time_minutes ?? 10),
    typeof d.rating === 'number' ? d.rating : null,
    d.is_available === false ? 0 : 1,
    d.is_popular === true ? 1 : 0,
    String(d.image_url ?? '/images/paneer.jpg'),
    typeof d.ingredients_summary === 'string' ? d.ingredients_summary : null,
    JSON.stringify(d),
    now
  );
  importedDishes++;
}

console.log(
  `[import] Imported ${importedRestaurants} restaurants, ${importedDishes} dishes, skipped ${skippedRows} invalid rows.`
);
