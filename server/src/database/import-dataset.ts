
/**
 * Repeatable PostgreSQL dataset importer for external JSON datasets.
 *
 * Usage:
 * npm run import:dataset -- --restaurants path/to/restaurants.json --dishes path/to/dishes.json
 *
 * Preserves unknown allergen/Jain values as null/'unknown'.
 * Never fabricates safety metadata.
 */

import fs from 'node:fs';
import { getDb, runInTransaction, initializeDatabase, closeDb } from './db.js';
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

function readJsonArray(filePath: string): Array<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf-8'));

  if (!Array.isArray(parsed)) {
    throw new Error(`Expected a JSON array in ${filePath}`);
  }

  return parsed as Array<Record<string, unknown>>;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (!args.restaurants || !args.dishes) {
    console.log(
      'Usage: npm run import:dataset -- --restaurants <file.json> --dishes <file.json>'
    );
    console.log(
      'No external dataset paths supplied. Run `npm run seed` to load the built-in 6-city dataset.'
    );
    return;
  }

  const rawRestaurants = readJsonArray(args.restaurants);
  const rawDishes = readJsonArray(args.dishes);

  const db = getDb();
  const now = new Date().toISOString();

  let importedRestaurants = 0;
  let importedDishes = 0;
  let skippedRows = 0;

  try {
    await initializeDatabase(db);
    await runInTransaction(db, async (client) => {
      // Import restaurants first to satisfy dish foreign keys.
      for (const r of rawRestaurants) {
        if (!r.id || !r.name || !r.city) {
          skippedRows++;
          continue;
        }

        await client.query(
          `
            INSERT INTO restaurants (
              id, name, description, city, cuisines_json, address,
              latitude, longitude, rating, rating_count, is_open,
              opens_at, closes_at, base_prep_minutes,
              delivery_fee_base_paise, min_order_paise, is_pure_veg,
              is_jain_available, price_level, image_url,
              source_metadata_json, created_at
            )
            VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
              $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22
            )
            ON CONFLICT (id) DO UPDATE SET
              name = EXCLUDED.name,
              is_open = EXCLUDED.is_open
          `,
          [
            String(r.id),
            String(r.name),
            String(r.description ?? ''),
            String(r.city),
            JSON.stringify(
              Array.isArray(r.cuisines)
                ? r.cuisines
                : [String(r.cuisine ?? 'Indian')]
            ),
            String(r.address ?? r.city),
            Number(r.latitude ?? 17.4399),
            Number(r.longitude ?? 78.4983),
            typeof r.rating === 'number' ? r.rating : null,
            Number(r.rating_count ?? 0),
            r.is_open !== false,
            String(r.opens_at ?? '09:00'),
            String(r.closes_at ?? '23:00'),
            Number(r.base_prep_minutes ?? 10),
            Number(r.delivery_fee_base_paise ?? 2500),
            Number(r.min_order_paise ?? 0),
            r.is_pure_veg === true,
            r.is_jain_available === true,
            Number(r.price_level ?? 2),
            String(r.image_url ?? '/images/biryani.jpg'),
            JSON.stringify(r),
            now,
          ]
        );

        importedRestaurants++;
      }

      // Import dishes after restaurants.
      for (const d of rawDishes) {
        if (!d.id || !d.restaurant_id || !d.name || d.price_paise == null) {
          skippedRows++;
          continue;
        }

        const hasAllergenMeta =
          Array.isArray(d.allergens) ||
          Array.isArray(d.allergens_contains);

        const contains = normalizeAllergenList(
          (d.allergens_contains ?? d.allergens) as string[] | undefined
        );

        const mayContain = normalizeAllergenList(
          d.allergens_may_contain as string[] | undefined
        );

        const status = !hasAllergenMeta
          ? 'unknown'
          : mayContain.length > 0
            ? 'may_contain'
            : 'verified';

        const jainFlag =
          typeof d.is_jain_friendly === 'boolean'
            ? d.is_jain_friendly
            : null;

        const spiceLevel = ['mild', 'medium', 'hot'].includes(
          String(d.spice_level)
        )
          ? String(d.spice_level)
          : 'medium';

        await client.query(
          `
            INSERT INTO dishes (
              id, restaurant_id, name, description, category,
              price_paise, is_veg, contains_egg, is_jain_friendly,
              contains_onion_garlic, spice_level,
              allergens_contains_json, allergens_may_contain_json,
              allergen_data_status, prep_time_minutes, rating,
              is_available, is_popular, image_url,
              ingredients_summary, source_metadata_json, created_at
            )
            VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
              $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22
            )
            ON CONFLICT (id) DO UPDATE SET
              price_paise = EXCLUDED.price_paise,
              is_available = EXCLUDED.is_available
          `,
          [
            String(d.id),
            String(d.restaurant_id),
            String(d.name),
            String(d.description ?? ''),
            String(d.category ?? 'Main Course'),
            Math.round(Number(d.price_paise)),
            d.is_veg === true,
            d.contains_egg === true,
            jainFlag,
            typeof d.contains_onion_garlic === 'boolean'
              ? d.contains_onion_garlic
              : null,
            spiceLevel,
            JSON.stringify(contains),
            JSON.stringify(mayContain),
            status,
            Number(d.prep_time_minutes ?? 10),
            typeof d.rating === 'number' ? d.rating : null,
            d.is_available !== false,
            d.is_popular === true,
            String(d.image_url ?? '/images/paneer.jpg'),
            typeof d.ingredients_summary === 'string'
              ? d.ingredients_summary
              : null,
            JSON.stringify(d),
            now,
          ]
        );

        importedDishes++;
      }
    });
  } finally {
    await closeDb();
  }

  console.log(
    `[import] Imported ${importedRestaurants} restaurants, ${importedDishes} dishes, skipped ${skippedRows} invalid rows.`
  );
}

main().catch((error: unknown) => {
  console.error('[import] Dataset import failed:', error);
  process.exitCode = 1;
});
