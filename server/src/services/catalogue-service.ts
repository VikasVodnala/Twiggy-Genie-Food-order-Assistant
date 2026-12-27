
import type { Pool, PoolClient } from 'pg';
import { CITY_DEFAULT_COORDS, type SupportedCity } from '../config.js';
import { calculateEta, estimateDishTotalPaise } from '../policies/budget-eta-policy.js';
import {
  normalizeAllergenList,
  stricterDiet,
  validateDishForProfile,
} from '../policies/diet-allergen-policy.js';
import {
  containsPromptInjectionSignal,
  sanitizeUntrustedText,
} from '../policies/sanitization-and-lifecycle.js';
import type {
  AuthContext,
  DietType,
  Dish,
  EtaBreakdown,
  Restaurant,
  SpiceLevel,
} from '../types.js';
import { DomainError } from '../utils/errors.js';

type DbConnection = Pool | PoolClient;

interface RawRestaurantRow {
  id: string;
  name: string;
  description: string;
  city: string;
  cuisines_json: string;
  address: string;
  latitude: number;
  longitude: number;
  rating: number | null;
  rating_count: number;
  is_open: boolean;
  opens_at: string;
  closes_at: string;
  base_prep_minutes: number;
  delivery_fee_base_paise: number;
  min_order_paise: number;
  is_pure_veg: boolean;
  is_jain_available: boolean;
  price_level: 1 | 2 | 3;
  image_url: string;
  source_metadata_json: string;
}

interface RawDishRow {
  id: string;
  restaurant_id: string;
  name: string;
  description: string;
  category: string;
  price_paise: number;
  is_veg: boolean;
  contains_egg: boolean;
  is_jain_friendly: boolean | null;
  contains_onion_garlic: boolean | null;
  spice_level: SpiceLevel;
  allergens_contains_json: string;
  allergens_may_contain_json: string;
  allergen_data_status: 'verified' | 'may_contain' | 'unknown';
  prep_time_minutes: number;
  rating: number | null;
  is_available: boolean;
  is_popular: boolean;
  image_url: string;
  ingredients_summary: string | null;
  source_metadata_json: string;
}

function parseJson<T>(value: string | T, fallback: T): T {
  if (typeof value !== 'string') return value ?? fallback;

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function mapRestaurant(row: RawRestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    city: row.city,
    cuisines: parseJson<string[]>(row.cuisines_json, []),
    address: row.address,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    rating: row.rating === null ? null : Number(row.rating),
    rating_count: Number(row.rating_count),
    is_open: row.is_open,
    opens_at: row.opens_at,
    closes_at: row.closes_at,
    base_prep_minutes: Number(row.base_prep_minutes),
    delivery_fee_base_paise: Number(row.delivery_fee_base_paise),
    min_order_paise: Number(row.min_order_paise),
    is_pure_veg: row.is_pure_veg,
    is_jain_available: row.is_jain_available,
    price_level: row.price_level,
    image_url: row.image_url,
    source_metadata: parseJson<Record<string, unknown>>(
      row.source_metadata_json,
      {},
    ),
  };
}

export function mapDish(row: RawDishRow): Dish {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    description: row.description,
    category: row.category,
    price_paise: Number(row.price_paise),
    is_veg: row.is_veg,
    contains_egg: row.contains_egg,
    is_jain_friendly: row.is_jain_friendly,
    contains_onion_garlic: row.contains_onion_garlic,
    spice_level: row.spice_level,
    allergens_contains: parseJson<string[]>(row.allergens_contains_json, []),
    allergens_may_contain: parseJson<string[]>(
      row.allergens_may_contain_json,
      [],
    ),
    allergen_data_status: row.allergen_data_status,
    prep_time_minutes: Number(row.prep_time_minutes),
    rating: row.rating === null ? null : Number(row.rating),
    is_available: row.is_available,
    is_popular: row.is_popular,
    image_url: row.image_url,
    ingredients_summary: row.ingredients_summary,
    source_metadata: parseJson<Record<string, unknown>>(
      row.source_metadata_json,
      {},
    ),
  };
}

function getUserReferenceCoords(
  auth: AuthContext | null,
  city: string,
): { lat: number; lng: number } {
  if (
    auth?.defaultAddress &&
    auth.defaultAddress.city.toLowerCase() === city.toLowerCase()
  ) {
    return {
      lat: auth.defaultAddress.latitude,
      lng: auth.defaultAddress.longitude,
    };
  }

  const key = Object.keys(CITY_DEFAULT_COORDS).find(
    (c) => c.toLowerCase() === city.toLowerCase(),
  ) as SupportedCity | undefined;

  return key
    ? CITY_DEFAULT_COORDS[key]
    : CITY_DEFAULT_COORDS.Hyderabad;
}

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  diet?: DietType;
  spice_level?: SpiceLevel;
  max_price_paise?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_now?: boolean;
  exclude_allergens?: string[];
  sort?: 'rating' | 'eta' | 'price_low' | 'name';
}

export interface DishSearchResult extends Dish {
  restaurant_name: string;
  restaurant_is_open: boolean;
  eta: EtaBreakdown;
  estimated_total_paise: number;
  eligible: boolean;
  rejection_reasons: string[];
  untrusted_content_flagged: boolean;
}

export interface RestaurantSearchResult extends Restaurant {
  eta: EtaBreakdown;
  matching_dish_count: number;
  sample_dishes: DishSearchResult[];
  untrusted_content_flagged: boolean;
}

export async function getRestaurantById(
  db: DbConnection,
  id: string,
): Promise<Restaurant> {
  const result = await db.query<RawRestaurantRow>(
    'SELECT * FROM restaurants WHERE id = $1',
    [id],
  );

  const row = result.rows[0];

  if (!row) {
    throw new DomainError(
      404,
      'NOT_FOUND',
      `Restaurant "${id}" was not found.`,
    );
  }

  return mapRestaurant(row);
}

export async function getDishById(
  db: DbConnection,
  id: string,
): Promise<Dish> {
  const result = await db.query<RawDishRow>(
    'SELECT * FROM dishes WHERE id = $1',
    [id],
  );

  const row = result.rows[0];

  if (!row) {
    throw new DomainError(404, 'NOT_FOUND', `Dish "${id}" was not found.`);
  }

  return mapDish(row);
}

export async function searchRestaurants(
  db: Pool,
  auth: AuthContext | null,
  params: SearchRestaurantsParams = {},
): Promise<{
  city: string;
  total_count: number;
  applied_filters: Record<string, unknown>;
  restaurants: RestaurantSearchResult[];
  relaxed_hint?: string;
}> {
  const city = params.city?.trim() || auth?.profile.city || 'Hyderabad';
  const coords = getUserReferenceCoords(auth, city);

  const effectiveDiet = auth
    ? stricterDiet(auth.profile.diet, params.diet)
    : params.diet ?? null;

  const effectiveAllergens = normalizeAllergenList([
    ...(auth?.profile.allergens ?? []),
    ...(params.exclude_allergens ?? []),
  ]);

  const restaurantResult = await db.query<RawRestaurantRow>(
    'SELECT * FROM restaurants WHERE LOWER(city) = LOWER($1)',
    [city],
  );

  const restaurants = restaurantResult.rows.map(mapRestaurant);
  const restaurantIds = restaurants.map((r) => r.id);

  const dishResult = restaurantIds.length
    ? await db.query<RawDishRow>(
        `SELECT * FROM dishes
         WHERE restaurant_id = ANY($1::text[])`,
        [restaurantIds],
      )
    : { rows: [] as RawDishRow[] };

  const dishesByRestaurant = new Map<string, Dish[]>();

  for (const row of dishResult.rows) {
    const dish = mapDish(row);
    const existing = dishesByRestaurant.get(dish.restaurant_id) ?? [];
    existing.push(dish);
    dishesByRestaurant.set(dish.restaurant_id, existing);
  }

  const queryLower = params.query?.trim().toLowerCase() ?? '';
  const cuisineLower = params.cuisine?.trim().toLowerCase() ?? '';
  const openOnly = params.open_now ?? false;

  const results: RestaurantSearchResult[] = [];

  for (const restaurant of restaurants) {
    if (openOnly && !restaurant.is_open) continue;

    if (
      params.min_rating !== undefined &&
      (restaurant.rating === null ||
        restaurant.rating < params.min_rating)
    ) {
      continue;
    }

    if (
      cuisineLower &&
      !restaurant.cuisines.some((c) =>
        c.toLowerCase().includes(cuisineLower),
      )
    ) {
      continue;
    }

    const dishes = dishesByRestaurant.get(restaurant.id) ?? [];

    const baseEta = calculateEta(
      restaurant.base_prep_minutes + 8,
      restaurant.latitude,
      restaurant.longitude,
      coords.lat,
      coords.lng,
    );

    const matchingDishes: DishSearchResult[] = [];

    for (const dish of dishes) {
      if (!dish.is_available) continue;

      if (
        params.spice_level &&
        dish.spice_level !== params.spice_level
      ) {
        continue;
      }

      const violations = validateDishForProfile(
        {
          diet: effectiveDiet,
          allergens: effectiveAllergens,
        },
        dish,
      );

      if (violations.length > 0) continue;

      const dishEta = calculateEta(
        dish.prep_time_minutes,
        restaurant.latitude,
        restaurant.longitude,
        coords.lat,
        coords.lng,
      );

      if (
        params.max_eta_minutes !== undefined &&
        dishEta.eta_min_minutes > params.max_eta_minutes
      ) {
        continue;
      }

      const estimatedTotal = estimateDishTotalPaise(
        dish.price_paise,
        restaurant,
        dishEta.distance_km,
        1,
      );

      if (
        params.max_price_paise !== undefined &&
        estimatedTotal > params.max_price_paise
      ) {
        continue;
      }

      if (queryLower) {
        const textBlob =
          `${restaurant.name} ${restaurant.cuisines.join(' ')} ` +
          `${dish.name} ${dish.category} ${dish.description} ${dish.spice_level}`
            .toLowerCase();

        const tokens = queryLower
          .split(/\s+/)
          .filter((token) => token.length > 1);

        if (!tokens.every((token) => textBlob.includes(token))) {
          continue;
        }
      }

      matchingDishes.push({
        ...dish,
        description: sanitizeUntrustedText(dish.description),
        restaurant_name: restaurant.name,
        restaurant_is_open: restaurant.is_open,
        eta: dishEta,
        estimated_total_paise: estimatedTotal,
        eligible: restaurant.is_open,
        rejection_reasons: restaurant.is_open
          ? []
          : ['Restaurant is currently closed'],
        untrusted_content_flagged: containsPromptInjectionSignal(
          dish.description,
        ),
      });
    }

    const hasDishFilter = Boolean(
      params.spice_level ||
        params.max_price_paise !== undefined ||
        params.max_eta_minutes !== undefined ||
        effectiveDiet ||
        effectiveAllergens.length > 0 ||
        queryLower,
    );

    if (hasDishFilter && matchingDishes.length === 0) {
      continue;
    }

    matchingDishes.sort(
      (a, b) =>
        (b.rating ?? 0) - (a.rating ?? 0) ||
        a.estimated_total_paise - b.estimated_total_paise,
    );

    const bestEta = matchingDishes[0]?.eta ?? baseEta;

    results.push({
      ...restaurant,
      description: sanitizeUntrustedText(restaurant.description),
      eta: bestEta,
      matching_dish_count: matchingDishes.length,
      sample_dishes: matchingDishes.slice(0, 4),
      untrusted_content_flagged: containsPromptInjectionSignal(
        restaurant.description,
      ),
    });
  }

  const sortMode = params.sort ?? 'rating';

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) {
      return a.is_open ? -1 : 1;
    }

    if (sortMode === 'eta') {
      return a.eta.eta_min_minutes - b.eta.eta_min_minutes;
    }

    if (sortMode === 'name') {
      return a.name.localeCompare(b.name);
    }

    if (sortMode === 'price_low') {
      const ap =
        a.sample_dishes[0]?.estimated_total_paise ??
        Number.MAX_SAFE_INTEGER;
      const bp =
        b.sample_dishes[0]?.estimated_total_paise ??
        Number.MAX_SAFE_INTEGER;

      return ap - bp;
    }

    return (b.rating ?? 0) - (a.rating ?? 0);
  });

  let relaxedHint: string | undefined;

  if (results.length === 0) {
    relaxedHint =
      'No open restaurants matched all constraints (including total payable budget, ETA, diet, and allergens). Try relaxing a non-safety filter such as spice level, max ETA, or budget.';
  }

  return {
    city,
    total_count: results.length,
    applied_filters: {
      city,
      query: params.query ?? null,
      cuisine: params.cuisine ?? null,
      diet: effectiveDiet,
      spice_level: params.spice_level ?? null,
      max_total_paise: params.max_price_paise ?? null,
      max_eta_minutes: params.max_eta_minutes ?? null,
      min_rating: params.min_rating ?? null,
      open_now: openOnly,
      exclude_allergens: effectiveAllergens,
    },
    restaurants: results,
    relaxed_hint: relaxedHint,
  };
}

export async function getRestaurantMenu(
  db: Pool,
  auth: AuthContext | null,
  restaurantId: string,
  options?: { category?: string; query?: string },
): Promise<{
  restaurant: Restaurant & {
    eta: EtaBreakdown;
    untrusted_content_flagged: boolean;
  };
  categories: string[];
  dishes: DishSearchResult[];
}> {
  const restaurant = await getRestaurantById(db, restaurantId);

  const coords = getUserReferenceCoords(auth, restaurant.city);

  const dishResult = await db.query<RawDishRow>(
    `SELECT *
     FROM dishes
     WHERE restaurant_id = $1
     ORDER BY is_popular DESC, category ASC, name ASC`,
    [restaurantId],
  );

  const allDishes = dishResult.rows.map(mapDish);

  const categories = Array.from(
    new Set(allDishes.map((dish) => dish.category)),
  );

  const qLower = options?.query?.trim().toLowerCase() ?? '';
  const catLower = options?.category?.trim().toLowerCase() ?? '';

  const enriched: DishSearchResult[] = [];

  for (const dish of allDishes) {
    if (
      catLower &&
      catLower !== 'all' &&
      dish.category.toLowerCase() !== catLower
    ) {
      continue;
    }

    if (qLower) {
      const hay =
        `${dish.name} ${dish.description} ${dish.category} ${dish.spice_level}`
          .toLowerCase();

      if (!hay.includes(qLower)) continue;
    }

    const eta = calculateEta(
      dish.prep_time_minutes,
      restaurant.latitude,
      restaurant.longitude,
      coords.lat,
      coords.lng,
    );

    const estimatedTotal = estimateDishTotalPaise(
      dish.price_paise,
      restaurant,
      eta.distance_km,
      1,
    );

    const violations = auth
      ? validateDishForProfile(
          {
            diet: auth.profile.diet,
            allergens: auth.profile.allergens,
          },
          dish,
        )
      : dish.is_available
        ? []
        : [
            {
              code: 'DISH_UNAVAILABLE' as const,
              message: 'Currently unavailable',
            },
          ];

    if (!restaurant.is_open) {
      violations.unshift({
        code: 'RESTAURANT_CLOSED',
        message: `${restaurant.name} is currently closed and not accepting orders.`,
      });
    }

    enriched.push({
      ...dish,
      description: sanitizeUntrustedText(dish.description),
      restaurant_name: restaurant.name,
      restaurant_is_open: restaurant.is_open,
      eta,
      estimated_total_paise: estimatedTotal,
      eligible: violations.length === 0,
      rejection_reasons: violations.map((v) => v.message),
      untrusted_content_flagged: containsPromptInjectionSignal(
        dish.description,
      ),
    });
  }

  const baseEta = calculateEta(
    restaurant.base_prep_minutes + 8,
    restaurant.latitude,
    restaurant.longitude,
    coords.lat,
    coords.lng,
  );

  return {
    restaurant: {
      ...restaurant,
      description: sanitizeUntrustedText(restaurant.description),
      eta: baseEta,
      untrusted_content_flagged: containsPromptInjectionSignal(
        restaurant.description,
      ),
    },
    categories,
    dishes: enriched,
  };
}

export async function searchDishes(
  db: Pool,
  auth: AuthContext | null,
  params: {
    query?: string;
    city?: string;
    diet?: DietType;
    spice_level?: SpiceLevel;
    max_total_paise?: number;
    max_eta_minutes?: number;
    popular_only?: boolean;
    open_now?: boolean;
    limit?: number;
  } = {},
): Promise<DishSearchResult[]> {
  const city = params.city?.trim() || auth?.profile.city || 'Hyderabad';

  const coords = getUserReferenceCoords(auth, city);

  const effectiveDiet = auth
    ? stricterDiet(auth.profile.diet, params.diet)
    : params.diet ?? null;

  const effectiveAllergens = auth?.profile.allergens ?? [];

  const values: unknown[] = [city];
  const conditions = ['LOWER(r.city) = LOWER($1)'];

  if (params.open_now) {
    conditions.push('r.is_open = TRUE');
  }

  if (params.popular_only) {
    conditions.push('d.is_popular = TRUE');
  }

  const rowsResult = await db.query<RawDishRow>(
    `SELECT d.*
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY d.is_popular DESC, d.rating DESC NULLS LAST`,
    values,
  );

  const qLower = params.query?.trim().toLowerCase() ?? '';

  const results: DishSearchResult[] = [];
  const restaurantCache = new Map<string, Restaurant>();

  for (const row of rowsResult.rows) {
    const dish = mapDish(row);

    let restaurant = restaurantCache.get(dish.restaurant_id);

    if (!restaurant) {
      restaurant = await getRestaurantById(db, dish.restaurant_id);
      restaurantCache.set(dish.restaurant_id, restaurant);
    }

    if (
      params.spice_level &&
      dish.spice_level !== params.spice_level
    ) {
      continue;
    }

    if (qLower) {
      const hay =
        `${dish.name} ${restaurant.name} ${restaurant.cuisines.join(' ')} ` +
        `${dish.category} ${dish.description}`.toLowerCase();

      const tokens = qLower
        .split(/\s+/)
        .filter((token) => token.length > 1);

      if (!tokens.every((token) => hay.includes(token))) {
        continue;
      }
    }

    const eta = calculateEta(
      dish.prep_time_minutes,
      restaurant.latitude,
      restaurant.longitude,
      coords.lat,
      coords.lng,
    );

    if (
      params.max_eta_minutes !== undefined &&
      eta.eta_min_minutes > params.max_eta_minutes
    ) {
      continue;
    }

    const estimatedTotal = estimateDishTotalPaise(
      dish.price_paise,
      restaurant,
      eta.distance_km,
      1,
    );

    if (
      params.max_total_paise !== undefined &&
      estimatedTotal > params.max_total_paise
    ) {
      continue;
    }

    const violations = validateDishForProfile(
      {
        diet: effectiveDiet,
        allergens: effectiveAllergens,
      },
      dish,
    );

    if (!restaurant.is_open) {
      violations.unshift({
        code: 'RESTAURANT_CLOSED',
        message: `${restaurant.name} is currently closed.`,
      });
    }

    results.push({
      ...dish,
      description: sanitizeUntrustedText(dish.description),
      restaurant_name: restaurant.name,
      restaurant_is_open: restaurant.is_open,
      eta,
      estimated_total_paise: estimatedTotal,
      eligible: violations.length === 0,
      rejection_reasons: violations.map((v) => v.message),
      untrusted_content_flagged: containsPromptInjectionSignal(
        dish.description,
      ),
    });

    if (results.length >= (params.limit ?? 30)) {
      break;
    }
  }

  return results;
}
