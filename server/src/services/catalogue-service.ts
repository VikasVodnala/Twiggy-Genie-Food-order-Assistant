import type { DatabaseSync } from 'node:sqlite';
import { CITY_DEFAULT_COORDS, type SupportedCity } from '../config.js';
import { calculateEta, estimateDishTotalPaise } from '../policies/budget-eta-policy.js';
import {
  normalizeAllergenList,
  stricterDiet,
  validateDishForProfile,
} from '../policies/diet-allergen-policy.js';
import { containsPromptInjectionSignal, sanitizeUntrustedText } from '../policies/sanitization-and-lifecycle.js';
import type {
  AuthContext,
  DietType,
  Dish,
  EtaBreakdown,
  Restaurant,
  SpiceLevel,
} from '../types.js';
import { DomainError } from '../utils/errors.js';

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
  is_open: number;
  opens_at: string;
  closes_at: string;
  base_prep_minutes: number;
  delivery_fee_base_paise: number;
  min_order_paise: number;
  is_pure_veg: number;
  is_jain_available: number;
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
  is_veg: number;
  contains_egg: number;
  is_jain_friendly: number | null;
  contains_onion_garlic: number | null;
  spice_level: SpiceLevel;
  allergens_contains_json: string;
  allergens_may_contain_json: string;
  allergen_data_status: 'verified' | 'may_contain' | 'unknown';
  prep_time_minutes: number;
  rating: number | null;
  is_available: number;
  is_popular: number;
  image_url: string;
  ingredients_summary: string | null;
  source_metadata_json: string;
}

export function mapRestaurant(row: RawRestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    city: row.city,
    cuisines: JSON.parse(row.cuisines_json) as string[],
    address: row.address,
    latitude: row.latitude,
    longitude: row.longitude,
    rating: row.rating,
    rating_count: row.rating_count,
    is_open: Boolean(row.is_open),
    opens_at: row.opens_at,
    closes_at: row.closes_at,
    base_prep_minutes: row.base_prep_minutes,
    delivery_fee_base_paise: row.delivery_fee_base_paise,
    min_order_paise: row.min_order_paise,
    is_pure_veg: Boolean(row.is_pure_veg),
    is_jain_available: Boolean(row.is_jain_available),
    price_level: row.price_level,
    image_url: row.image_url,
    source_metadata: JSON.parse(row.source_metadata_json) as Record<string, unknown>,
  };
}

export function mapDish(row: RawDishRow): Dish {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    description: row.description,
    category: row.category,
    price_paise: row.price_paise,
    is_veg: Boolean(row.is_veg),
    contains_egg: Boolean(row.contains_egg),
    is_jain_friendly: row.is_jain_friendly === null ? null : Boolean(row.is_jain_friendly),
    contains_onion_garlic:
      row.contains_onion_garlic === null ? null : Boolean(row.contains_onion_garlic),
    spice_level: row.spice_level,
    allergens_contains: JSON.parse(row.allergens_contains_json) as string[],
    allergens_may_contain: JSON.parse(row.allergens_may_contain_json) as string[],
    allergen_data_status: row.allergen_data_status,
    prep_time_minutes: row.prep_time_minutes,
    rating: row.rating,
    is_available: Boolean(row.is_available),
    is_popular: Boolean(row.is_popular),
    image_url: row.image_url,
    ingredients_summary: row.ingredients_summary,
    source_metadata: JSON.parse(row.source_metadata_json) as Record<string, unknown>,
  };
}

function getUserReferenceCoords(auth: AuthContext | null, city: string): { lat: number; lng: number } {
  if (auth?.defaultAddress && auth.defaultAddress.city.toLowerCase() === city.toLowerCase()) {
    return { lat: auth.defaultAddress.latitude, lng: auth.defaultAddress.longitude };
  }
  const key = Object.keys(CITY_DEFAULT_COORDS).find(
    (c) => c.toLowerCase() === city.toLowerCase()
  ) as SupportedCity | undefined;
  return key ? CITY_DEFAULT_COORDS[key] : CITY_DEFAULT_COORDS.Hyderabad;
}

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  diet?: DietType;
  spice_level?: SpiceLevel;
  max_price_paise?: number; // Interpreted as max total payable including fees & tax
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

export function getRestaurantById(db: DatabaseSync, id: string): Restaurant {
  const row = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(id) as
    | RawRestaurantRow
    | undefined;
  if (!row) {
    throw new DomainError(404, 'NOT_FOUND', `Restaurant "${id}" was not found.`);
  }
  return mapRestaurant(row);
}

export function getDishById(db: DatabaseSync, id: string): Dish {
  const row = db.prepare('SELECT * FROM dishes WHERE id = ?').get(id) as RawDishRow | undefined;
  if (!row) {
    throw new DomainError(404, 'NOT_FOUND', `Dish "${id}" was not found.`);
  }
  return mapDish(row);
}

export function searchRestaurants(
  db: DatabaseSync,
  auth: AuthContext | null,
  params: SearchRestaurantsParams = {}
): {
  city: string;
  total_count: number;
  applied_filters: Record<string, unknown>;
  restaurants: RestaurantSearchResult[];
  relaxed_hint?: string;
} {
  const city = params.city?.trim() || auth?.profile.city || 'Hyderabad';
  const coords = getUserReferenceCoords(auth, city);

  // Enforce profile diet as hard floor (can only tighten via query)
  const effectiveDiet = auth
    ? stricterDiet(auth.profile.diet, params.diet)
    : params.diet ?? null;

  const effectiveAllergens = normalizeAllergenList([
    ...(auth?.profile.allergens ?? []),
    ...(params.exclude_allergens ?? []),
  ]);

  const rawRows = db
    .prepare('SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?)')
    .all(city) as unknown as RawRestaurantRow[];

  const restaurants = rawRows.map(mapRestaurant);
  const queryLower = params.query?.trim().toLowerCase() ?? '';
  const cuisineLower = params.cuisine?.trim().toLowerCase() ?? '';
  const openOnly = params.open_now ?? false;

  const results: RestaurantSearchResult[] = [];

  for (const r of restaurants) {
    if (openOnly && !r.is_open) continue;
    if (params.min_rating !== undefined && (r.rating === null || r.rating < params.min_rating)) {
      continue;
    }
    if (
      cuisineLower &&
      !r.cuisines.some((c) => c.toLowerCase().includes(cuisineLower))
    ) {
      continue;
    }

    const dishRows = db
      .prepare('SELECT * FROM dishes WHERE restaurant_id = ?')
      .all(r.id) as unknown as RawDishRow[];
    const dishes = dishRows.map(mapDish);

    const baseEta = calculateEta(r.base_prep_minutes + 8, r.latitude, r.longitude, coords.lat, coords.lng);

    const matchingDishes: DishSearchResult[] = [];
    for (const d of dishes) {
      if (!d.is_available) continue;
      if (params.spice_level && d.spice_level !== params.spice_level) continue;

      const violations = validateDishForProfile(
        { diet: effectiveDiet, allergens: effectiveAllergens },
        d
      );
      if (violations.length > 0) continue;

      const dishEta = calculateEta(d.prep_time_minutes, r.latitude, r.longitude, coords.lat, coords.lng);
      if (params.max_eta_minutes !== undefined && dishEta.eta_min_minutes > params.max_eta_minutes) {
        continue;
      }

      const estimatedTotal = estimateDishTotalPaise(d.price_paise, r, dishEta.distance_km, 1);
      if (params.max_price_paise !== undefined && estimatedTotal > params.max_price_paise) {
        continue;
      }

      if (queryLower) {
        const textBlob = `${r.name} ${r.cuisines.join(' ')} ${d.name} ${d.category} ${d.description} ${d.spice_level}`.toLowerCase();
        const tokens = queryLower.split(/\s+/).filter((t) => t.length > 1);
        const matchesQuery = tokens.every((tok) => textBlob.includes(tok));
        if (!matchesQuery) continue;
      }

      matchingDishes.push({
        ...d,
        description: sanitizeUntrustedText(d.description),
        restaurant_name: r.name,
        restaurant_is_open: r.is_open,
        eta: dishEta,
        estimated_total_paise: estimatedTotal,
        eligible: r.is_open,
        rejection_reasons: r.is_open ? [] : ['Restaurant is currently closed'],
        untrusted_content_flagged: containsPromptInjectionSignal(d.description),
      });
    }

    // If strict dish-level filters are active, require at least one compliant dish
    const hasDishFilter = Boolean(
      params.spice_level ||
        params.max_price_paise !== undefined ||
        params.max_eta_minutes !== undefined ||
        effectiveDiet ||
        effectiveAllergens.length > 0 ||
        queryLower
    );

    if (hasDishFilter && matchingDishes.length === 0) {
      continue;
    }

    // Sort matching dishes by rating desc, then estimated total asc
    matchingDishes.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.estimated_total_paise - b.estimated_total_paise);

    const bestEta = matchingDishes[0]?.eta ?? baseEta;

    results.push({
      ...r,
      description: sanitizeUntrustedText(r.description),
      eta: bestEta,
      matching_dish_count: matchingDishes.length,
      sample_dishes: matchingDishes.slice(0, 4),
      untrusted_content_flagged: containsPromptInjectionSignal(r.description),
    });
  }

  // Sort restaurants
  const sortMode = params.sort ?? 'rating';
  results.sort((a, b) => {
    // Open restaurants always precede closed ones unless sorted differently
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (sortMode === 'eta') return a.eta.eta_min_minutes - b.eta.eta_min_minutes;
    if (sortMode === 'name') return a.name.localeCompare(b.name);
    if (sortMode === 'price_low') {
      const ap = a.sample_dishes[0]?.estimated_total_paise ?? Number.MAX_SAFE_INTEGER;
      const bp = b.sample_dishes[0]?.estimated_total_paise ?? Number.MAX_SAFE_INTEGER;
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

export function getRestaurantMenu(
  db: DatabaseSync,
  auth: AuthContext | null,
  restaurantId: string,
  options?: { category?: string; query?: string }
): {
  restaurant: Restaurant & { eta: EtaBreakdown; untrusted_content_flagged: boolean };
  categories: string[];
  dishes: DishSearchResult[];
} {
  const restaurant = getRestaurantById(db, restaurantId);
  const coords = getUserReferenceCoords(auth, restaurant.city);

  const dishRows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY is_popular DESC, category ASC, name ASC')
    .all(restaurantId) as unknown as RawDishRow[];

  const allDishes = dishRows.map(mapDish);
  const categories = Array.from(new Set(allDishes.map((d) => d.category)));

  const qLower = options?.query?.trim().toLowerCase() ?? '';
  const catLower = options?.category?.trim().toLowerCase() ?? '';

  const enriched: DishSearchResult[] = [];
  for (const d of allDishes) {
    if (catLower && catLower !== 'all' && d.category.toLowerCase() !== catLower) continue;
    if (qLower) {
      const hay = `${d.name} ${d.description} ${d.category} ${d.spice_level}`.toLowerCase();
      if (!hay.includes(qLower)) continue;
    }

    const eta = calculateEta(
      d.prep_time_minutes,
      restaurant.latitude,
      restaurant.longitude,
      coords.lat,
      coords.lng
    );
    const estimatedTotal = estimateDishTotalPaise(d.price_paise, restaurant, eta.distance_km, 1);

    const violations = auth
      ? validateDishForProfile({ diet: auth.profile.diet, allergens: auth.profile.allergens }, d)
      : d.is_available
        ? []
        : [{ code: 'DISH_UNAVAILABLE' as const, message: 'Currently unavailable' }];

    if (!restaurant.is_open) {
      violations.unshift({
        code: 'RESTAURANT_CLOSED',
        message: `${restaurant.name} is currently closed and not accepting orders.`,
      });
    }

    enriched.push({
      ...d,
      description: sanitizeUntrustedText(d.description),
      restaurant_name: restaurant.name,
      restaurant_is_open: restaurant.is_open,
      eta,
      estimated_total_paise: estimatedTotal,
      eligible: violations.length === 0,
      rejection_reasons: violations.map((v) => v.message),
      untrusted_content_flagged: containsPromptInjectionSignal(d.description),
    });
  }

  const baseEta = calculateEta(
    restaurant.base_prep_minutes + 8,
    restaurant.latitude,
    restaurant.longitude,
    coords.lat,
    coords.lng
  );

  return {
    restaurant: {
      ...restaurant,
      description: sanitizeUntrustedText(restaurant.description),
      eta: baseEta,
      untrusted_content_flagged: containsPromptInjectionSignal(restaurant.description),
    },
    categories,
    dishes: enriched,
  };
}

export function searchDishes(
  db: DatabaseSync,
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
  } = {}
): DishSearchResult[] {
  const city = params.city?.trim() || auth?.profile.city || 'Hyderabad';
  const coords = getUserReferenceCoords(auth, city);
  const effectiveDiet = auth ? stricterDiet(auth.profile.diet, params.diet) : params.diet ?? null;
  const effectiveAllergens = auth?.profile.allergens ?? [];

  const rows = db
    .prepare(`
      SELECT d.*
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE LOWER(r.city) = LOWER(?)
      ${params.open_now ? 'AND r.is_open = 1' : ''}
      ${params.popular_only ? 'AND d.is_popular = 1' : ''}
      ORDER BY d.is_popular DESC, d.rating DESC
    `)
    .all(city) as unknown as RawDishRow[];

  const qLower = params.query?.trim().toLowerCase() ?? '';
  const results: DishSearchResult[] = [];
  const restaurantCache = new Map<string, Restaurant>();

  for (const row of rows) {
    const d = mapDish(row);
    let r = restaurantCache.get(d.restaurant_id);
    if (!r) {
      r = getRestaurantById(db, d.restaurant_id);
      restaurantCache.set(d.restaurant_id, r);
    }

    if (params.spice_level && d.spice_level !== params.spice_level) continue;
    if (qLower) {
      const hay = `${d.name} ${r.name} ${r.cuisines.join(' ')} ${d.category} ${d.description}`.toLowerCase();
      const tokens = qLower.split(/\s+/).filter((t) => t.length > 1);
      if (!tokens.every((t) => hay.includes(t))) continue;
    }

    const eta = calculateEta(d.prep_time_minutes, r.latitude, r.longitude, coords.lat, coords.lng);
    if (params.max_eta_minutes !== undefined && eta.eta_min_minutes > params.max_eta_minutes) {
      continue;
    }
    const estimatedTotal = estimateDishTotalPaise(d.price_paise, r, eta.distance_km, 1);
    if (params.max_total_paise !== undefined && estimatedTotal > params.max_total_paise) {
      continue;
    }

    const violations = validateDishForProfile(
      { diet: effectiveDiet, allergens: effectiveAllergens },
      d
    );
    if (!r.is_open) {
      violations.unshift({
        code: 'RESTAURANT_CLOSED',
        message: `${r.name} is currently closed.`,
      });
    }

    results.push({
      ...d,
      description: sanitizeUntrustedText(d.description),
      restaurant_name: r.name,
      restaurant_is_open: r.is_open,
      eta,
      estimated_total_paise: estimatedTotal,
      eligible: violations.length === 0,
      rejection_reasons: violations.map((v) => v.message),
      untrusted_content_flagged: containsPromptInjectionSignal(d.description),
    });

    if (results.length >= (params.limit ?? 30)) break;
  }

  return results;
}
