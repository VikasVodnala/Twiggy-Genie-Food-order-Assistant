import type { AllergenId, DietType, Dish, PolicyViolation } from '../types.js';

/**
 * Canonical allergen normalization map.
 * Normalizes synonyms and dataset variations into canonical IDs.
 */
const ALLERGEN_SYNONYMS: Record<string, AllergenId> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  moongphali: 'peanut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  tree_nut: 'tree_nut',
  tree_nuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  pistachio: 'tree_nut',
  walnut: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  milk: 'milk',
  dairy: 'milk',
  lactose: 'milk',
  paneer: 'milk',
  ghee: 'milk',
  butter: 'milk',
  cream: 'milk',
  cheese: 'milk',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  tofu: 'soy',
  wheat: 'wheat',
  gluten: 'wheat',
  maida: 'wheat',
  atta: 'wheat',
  egg: 'egg',
  eggs: 'egg',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  fish: 'fish',
  seafood: 'fish',
  sesame: 'sesame',
  til: 'sesame',
  mustard: 'mustard',
  rai: 'mustard',
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[-_]+/g, ' ');
  return ALLERGEN_SYNONYMS[cleaned] ?? ALLERGEN_SYNONYMS[raw.trim().toLowerCase()] ?? cleaned.replace(/\s+/g, '_');
}

export function normalizeAllergenList(rawList: string[] | null | undefined): string[] {
  if (!Array.isArray(rawList)) return [];
  const unique = new Set<string>();
  for (const item of rawList) {
    if (typeof item === 'string' && item.trim().length > 0) {
      unique.add(normalizeAllergen(item));
    }
  }
  return Array.from(unique);
}

/**
 * Strict allergen enforcement (pure function).
 * Policy:
 * - If user has NO declared allergens: return no allergen blocking violations,
 *   but note that unknown allergen data is never claimed allergen-free.
 * - If user has declared allergens:
 *   1. If dish allergen_data_status === 'unknown': BLOCK conservatively (ALLERGEN_DATA_UNKNOWN).
 *   2. If any dish.allergens_contains matches user allergen: BLOCK (ALLERGEN_CONFLICT).
 *   3. If any dish.allergens_may_contain matches user allergen: BLOCK conservatively (ALLERGEN_MAY_CONTAIN).
 */
export function validateAllergensForProfile(
  userAllergens: string[],
  dish: Pick<Dish, 'id' | 'name' | 'allergens_contains' | 'allergens_may_contain' | 'allergen_data_status'>,
  extraExcludeAllergens: string[] = []
): PolicyViolation[] {
  const effectiveAllergens = normalizeAllergenList([...userAllergens, ...extraExcludeAllergens]);
  if (effectiveAllergens.length === 0) {
    return [];
  }

  const violations: PolicyViolation[] = [];
  const dishContains = normalizeAllergenList(dish.allergens_contains);
  const dishMayContain = normalizeAllergenList(dish.allergens_may_contain);

  if (dish.allergen_data_status === 'unknown') {
    violations.push({
      code: 'ALLERGEN_DATA_UNKNOWN',
      dish_id: dish.id,
      dish_name: dish.name,
      allergens: effectiveAllergens,
      message: `Allergen information is unavailable for "${dish.name}". Under our conservative safety policy, this dish cannot be confirmed safe for your allergy profile (${effectiveAllergens.join(', ')}).`,
    });
    return violations;
  }

  const directMatches = effectiveAllergens.filter((a) => dishContains.includes(a));
  if (directMatches.length > 0) {
    violations.push({
      code: 'ALLERGEN_CONFLICT',
      dish_id: dish.id,
      dish_name: dish.name,
      allergens: directMatches,
      message: `"${dish.name}" contains ${directMatches.join(', ')}, which conflicts with your allergen restrictions.`,
    });
  }

  const mayContainMatches = effectiveAllergens.filter(
    (a) => dishMayContain.includes(a) && !directMatches.includes(a)
  );
  if (mayContainMatches.length > 0) {
    violations.push({
      code: 'ALLERGEN_MAY_CONTAIN',
      dish_id: dish.id,
      dish_name: dish.name,
      allergens: mayContainMatches,
      message: `"${dish.name}" may contain traces of ${mayContainMatches.join(', ')}. Blocked under our conservative allergen policy.`,
    });
  }

  return violations;
}

/**
 * Strict dietary policy (pure function).
 * Documented policy:
 * - 'veg' (strict lacto-vegetarian): requires dish.is_veg === true AND dish.contains_egg === false.
 * - 'jain': requires dish.is_veg === true AND dish.contains_egg === false AND dish.is_jain_friendly === true
 *           AND dish.contains_onion_garlic !== true. If is_jain_friendly is null (unknown), return JAIN_UNVERIFIED.
 * - 'eggetarian': requires dish.is_veg === true OR dish.contains_egg === true (no meat/fish).
 * - 'nonveg': permits all dietary categories.
 * - null (unspecified profile diet): permits all unless a query-level diet override is provided.
 */
export function validateDietForProfile(
  diet: DietType | null,
  dish: Pick<Dish, 'id' | 'name' | 'is_veg' | 'contains_egg' | 'is_jain_friendly' | 'contains_onion_garlic'>
): PolicyViolation[] {
  if (!diet || diet === 'nonveg') {
    return [];
  }

  const violations: PolicyViolation[] = [];

  if (diet === 'eggetarian') {
    // Eggetarian allows vegetarian dishes and egg dishes, rejects meat/fish.
    // Our schema encodes meat/fish dishes as is_veg=false && contains_egg=false (or meat with egg also is_veg=false & non-veg).
    // Note: pure egg dishes have is_veg=false, contains_egg=true (and non-meat flag in our model).
    if (!dish.is_veg && !dish.contains_egg) {
      violations.push({
        code: 'DIET_MISMATCH',
        dish_id: dish.id,
        dish_name: dish.name,
        message: `"${dish.name}" is non-vegetarian and conflicts with your eggetarian diet.`,
      });
    }
    return violations;
  }

  if (diet === 'veg') {
    if (!dish.is_veg) {
      violations.push({
        code: 'DIET_MISMATCH',
        dish_id: dish.id,
        dish_name: dish.name,
        message: dish.contains_egg
          ? `"${dish.name}" contains egg and is excluded under our strict vegetarian policy (use Eggetarian if you eat eggs).`
          : `"${dish.name}" is non-vegetarian and conflicts with your vegetarian diet.`,
      });
    } else if (dish.contains_egg) {
      violations.push({
        code: 'DIET_MISMATCH',
        dish_id: dish.id,
        dish_name: dish.name,
        message: `"${dish.name}" contains egg and is excluded under our strict vegetarian policy.`,
      });
    }
    return violations;
  }

  if (diet === 'jain') {
    if (!dish.is_veg || dish.contains_egg) {
      violations.push({
        code: 'DIET_MISMATCH',
        dish_id: dish.id,
        dish_name: dish.name,
        message: `"${dish.name}" is not vegetarian and conflicts with your Jain diet.`,
      });
      return violations;
    }
    if (dish.is_jain_friendly === null) {
      violations.push({
        code: 'JAIN_UNVERIFIED',
        dish_id: dish.id,
        dish_name: dish.name,
        message: `Jain suitability is not verified for "${dish.name}". We never infer Jain safety from vegetarian status alone.`,
      });
      return violations;
    }
    if (!dish.is_jain_friendly || dish.contains_onion_garlic === true) {
      violations.push({
        code: 'DIET_MISMATCH',
        dish_id: dish.id,
        dish_name: dish.name,
        message: `"${dish.name}" is not Jain-friendly (may include onion, garlic, or root vegetables).`,
      });
    }
  }

  return violations;
}

/**
 * Combined pure validation function for dish eligibility against profile & extra constraints.
 */
export function validateDishForProfile(
  profile: { diet: DietType | null; allergens: string[] },
  dish: Dish,
  options?: { extraExcludeAllergens?: string[]; dietOverride?: DietType }
): PolicyViolation[] {
  const effectiveDiet = options?.dietOverride
    ? stricterDiet(profile.diet, options.dietOverride)
    : profile.diet;

  const violations: PolicyViolation[] = [];
  if (!dish.is_available) {
    violations.push({
      code: 'DISH_UNAVAILABLE',
      dish_id: dish.id,
      dish_name: dish.name,
      message: `"${dish.name}" is currently unavailable.`,
    });
  }

  violations.push(...validateDietForProfile(effectiveDiet, dish));
  violations.push(
    ...validateAllergensForProfile(profile.allergens, dish, options?.extraExcludeAllergens ?? [])
  );

  return violations;
}

const DIET_STRICTNESS: Record<DietType, number> = {
  jain: 4,
  veg: 3,
  eggetarian: 2,
  nonveg: 1,
};

/**
 * Profile diet acts as a hard floor unless explicitly relaxed via profile update.
 * A request can only make diet stricter (e.g. a veg user asking for jain).
 */
export function stricterDiet(profileDiet: DietType | null, requestedDiet?: DietType): DietType | null {
  if (!profileDiet) return requestedDiet ?? null;
  if (!requestedDiet) return profileDiet;
  return DIET_STRICTNESS[requestedDiet] >= DIET_STRICTNESS[profileDiet]
    ? requestedDiet
    : profileDiet;
}
