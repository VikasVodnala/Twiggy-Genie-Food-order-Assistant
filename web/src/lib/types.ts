export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type SpiceLevel = 'mild' | 'medium' | 'hot';
export type AllergenDataStatus = 'verified' | 'may_contain' | 'unknown';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  is_eval: boolean;
}

export interface UserProfile {
  user_id: string;
  city: string;
  diet: DietType | null;
  allergens: string[];
  default_budget_paise: number;
}

export interface Address {
  id: string;
  label: string;
  line1: string;
  area: string;
  city: string;
  pincode: string;
  latitude: number;
  longitude: number;
  is_default: boolean;
}

export interface AuthContextData {
  user: User;
  profile: UserProfile;
  addresses: Address[];
  defaultAddress: Address | null;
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

export interface DishItem {
  id: string;
  restaurant_id: string;
  restaurant_name?: string;
  restaurant_is_open?: boolean;
  name: string;
  description: string;
  category: string;
  price_paise: number;
  is_veg: boolean;
  contains_egg: boolean;
  is_jain_friendly: boolean | null;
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
  eta?: EtaBreakdown;
  estimated_total_paise?: number;
  eligible?: boolean;
  rejection_reasons?: string[];
  untrusted_content_flagged?: boolean;
}

export interface RestaurantItem {
  id: string;
  name: string;
  description: string;
  city: string;
  cuisines: string[];
  address: string;
  rating: number | null;
  rating_count: number;
  is_open: boolean;
  opens_at: string;
  closes_at: string;
  delivery_fee_base_paise: number;
  min_order_paise: number;
  is_pure_veg: boolean;
  is_jain_available: boolean;
  price_level: 1 | 2 | 3;
  image_url: string;
  eta: EtaBreakdown;
  matching_dish_count?: number;
  sample_dishes?: DishItem[];
  untrusted_content_flagged?: boolean;
}

export interface PolicyViolation {
  code: string;
  message: string;
  dish_id?: string;
  dish_name?: string;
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
}

export interface OrderPreview {
  confirmation_id: string;
  cart_version: number;
  restaurant: { id: string; name: string; city: string; image_url: string };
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
}

export interface OrderView {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_image_url: string;
  address: { label: string; line1: string; area: string; city: string; pincode: string };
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
  history: Array<{
    id: string;
    previous_status: OrderStatus | null;
    new_status: OrderStatus;
    source: string;
    note: string | null;
    created_at: string;
  }>;
  created_at: string;
  updated_at: string;
}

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

export interface GenieChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_trace: ToolTraceEntry[];
  recommendations?: DishItem[];
  preview?: OrderPreview | null;
  order?: OrderView | null;
  clarification?: { question: string; options: string[] } | null;
  high_value_prompt?: boolean;
  created_at: string;
}

export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? `₹${rupees.toLocaleString('en-IN')}` : `₹${rupees.toFixed(2)}`;
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

export const SUPPORTED_CITIES = ['Hyderabad', 'Bengaluru', 'Mumbai', 'Delhi', 'Chennai', 'Pune'] as const;

export const COMMON_ALLERGENS = [
  { id: 'peanut', label: 'Peanuts' },
  { id: 'tree_nut', label: 'Tree nuts' },
  { id: 'milk', label: 'Dairy / Milk' },
  { id: 'soy', label: 'Soy' },
  { id: 'wheat', label: 'Wheat / Gluten' },
  { id: 'egg', label: 'Egg' },
  { id: 'sesame', label: 'Sesame' },
  { id: 'shellfish', label: 'Shellfish' },
  { id: 'fish', label: 'Fish' },
  { id: 'mustard', label: 'Mustard' },
];
