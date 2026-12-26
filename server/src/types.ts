export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export type SpiceLevel = 'mild' | 'medium' | 'hot';

export type AllergenId =
  | 'peanut'
  | 'tree_nut'
  | 'milk'
  | 'soy'
  | 'wheat'
  | 'egg'
  | 'shellfish'
  | 'fish'
  | 'sesame'
  | 'mustard'
  | 'other';

export type AllergenDataStatus = 'verified' | 'may_contain' | 'unknown';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type PolicyViolationCode =
  | 'DIET_MISMATCH'
  | 'JAIN_UNVERIFIED'
  | 'ALLERGEN_CONFLICT'
  | 'ALLERGEN_MAY_CONTAIN'
  | 'ALLERGEN_DATA_UNKNOWN'
  | 'RESTAURANT_CLOSED'
  | 'DISH_UNAVAILABLE'
  | 'BUDGET_EXCEEDED'
  | 'DIFFERENT_RESTAURANT'
  | 'QUANTITY_INVALID'
  | 'MINIMUM_ORDER_NOT_MET'
  | 'PRICE_CHANGED'
  | 'CONFIRMATION_INVALID'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_USED'
  | 'CART_CHANGED'
  | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
  | 'CANCELLATION_NOT_ALLOWED'
  | 'NOT_FOUND'
  | 'FORBIDDEN';

export interface PolicyViolation {
  code: PolicyViolationCode;
  message: string;
  dish_id?: string;
  dish_name?: string;
  allergens?: string[];
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  is_eval: boolean;
  created_at: string;
  updated_at: string;
}

export interface UserProfile {
  user_id: string;
  city: string;
  diet: DietType | null;
  allergens: string[];
  default_budget_paise: number;
  created_at: string;
  updated_at: string;
}

export interface Address {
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

export interface Restaurant {
  id: string;
  name: string;
  description: string;
  city: string;
  cuisines: string[];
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
  source_metadata: Record<string, unknown>;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  description: string;
  category: string;
  price_paise: number;
  is_veg: boolean;
  contains_egg: boolean;
  is_jain_friendly: boolean | null; // null = unknown/unverified
  contains_onion_garlic: boolean | null;
  spice_level: SpiceLevel;
  allergens_contains: string[];
  allergens_may_contain: string[];
  allergen_data_status: AllergenDataStatus;
  prep_time_minutes: number;
  rating: number | null;
  is_available: boolean;
  is_popular: boolean;
  image_url: string;
  ingredients_summary: string | null;
  source_metadata: Record<string, unknown>;
}

export interface EtaBreakdown {
  prep_minutes: number;
  distance_km: number;
  travel_minutes: number;
  dispatch_buffer_minutes: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
  basis: string;
}

export interface CartItemView {
  id: string;
  dish_id: string;
  dish_name: string;
  category: string;
  image_url: string;
  quantity: number;
  unit_price_paise: number;
  line_total_paise: number;
  is_veg: boolean;
  contains_egg: boolean;
  is_jain_friendly: boolean | null;
  spice_level: SpiceLevel;
  allergens_contains: string[];
  allergens_may_contain: string[];
  allergen_data_status: AllergenDataStatus;
  is_available: boolean;
  policy_issues: PolicyViolation[];
}

export interface PricingBreakdown {
  subtotal_paise: number;
  delivery_fee_paise: number;
  platform_fee_paise: number;
  tax_paise: number;
  discount_paise: number;
  total_paise: number;
  budget_paise: number | null;
  within_budget: boolean;
  high_value_confirmation_required: boolean;
}

export interface CartView {
  id: string | null;
  user_id: string;
  version: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    min_order_paise: number;
    image_url: string;
    cuisines: string[];
  } | null;
  items: CartItemView[];
  item_count: number;
  pricing: PricingBreakdown;
  eta: EtaBreakdown | null;
  valid_for_checkout: boolean;
  violations: PolicyViolation[];
  updated_at: string | null;
}

export interface OrderPreview {
  confirmation_id: string;
  cart_id: string;
  cart_version: number;
  cart_hash: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    image_url: string;
  };
  address: Address;
  items: CartItemView[];
  pricing: PricingBreakdown;
  eta: EtaBreakdown;
  diet_allergen_check: {
    passed: boolean;
    diet: DietType | null;
    allergens_checked: string[];
    notes: string[];
  };
  high_value_confirmation_required: boolean;
  confirmation_prompt: string;
  expires_at: string;
  created_at: string;
}

export interface OrderStatusEvent {
  id: string;
  order_id: string;
  previous_status: OrderStatus | null;
  new_status: OrderStatus;
  source: string;
  note: string | null;
  created_at: string;
}

export interface OrderView {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_image_url: string;
  address: {
    label: string;
    line1: string;
    area: string;
    city: string;
    pincode: string;
  };
  status: OrderStatus;
  subtotal_paise: number;
  delivery_fee_paise: number;
  platform_fee_paise: number;
  tax_paise: number;
  total_paise: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
  eta_basis: string;
  can_cancel: boolean;
  cancellation_reason: string | null;
  is_simulated: boolean;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price_paise: number;
    line_total_paise: number;
    is_veg: boolean;
    is_jain_friendly: boolean | null;
  }>;
  history: OrderStatusEvent[];
  created_at: string;
  updated_at: string;
}

export type GenieState =
  | 'COLLECTING_INTENT'
  | 'SEARCHING'
  | 'PRESENTING_OPTIONS'
  | 'EDITING_CART'
  | 'CART_REVIEW'
  | 'AWAITING_CONFIRMATION'
  | 'PLACING_ORDER'
  | 'ORDER_TRACKING'
  | 'ERROR_RECOVERY';

export interface ToolTraceEntry {
  id: string;
  tool_name: string;
  label: string;
  status: 'completed' | 'blocked' | 'error';
  input_summary: Record<string, unknown>;
  result_summary: string;
  duration_ms: number;
  error?: string;
}

export interface AuthContext {
  user: User;
  profile: UserProfile;
  addresses: Address[];
  defaultAddress: Address | null;
}

export interface GenieStructuredIntent {
  query?: string;
  city?: string;
  cuisine?: string;
  diet?: DietType;
  exclude_allergens: string[];
  spice_level?: SpiceLevel;
  max_total_paise?: number;
  max_eta_minutes?: number;
  min_rating?: number;
  quantity?: number;
  jain_only?: boolean;
  no_onion_garlic?: boolean;
}
