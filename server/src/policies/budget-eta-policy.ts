import type { EtaBreakdown, PricingBreakdown, Restaurant } from '../types.js';

export const PLATFORM_FEE_PAISE = 600; // ₹6.00
export const GST_RATE = 0.05; // 5% GST on food subtotal
export const HIGH_VALUE_THRESHOLD_PAISE = 200000; // ₹2,000.00
export const MAX_ITEM_QUANTITY = 20;

/**
 * Haversine great-circle distance in kilometers between two coordinates.
 */
export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Transparent server-side ETA calculation:
 * prep_time_minutes + distance-based travel time (3.5 min/km urban estimate, min 5 min) + 3 min dispatch buffer.
 */
export function calculateEta(
  prepMinutes: number,
  restaurantLat: number,
  restaurantLng: number,
  userLat: number,
  userLng: number
): EtaBreakdown {
  const distanceKm = calculateDistanceKm(restaurantLat, restaurantLng, userLat, userLng);
  const travelMinutes = Math.max(5, Math.round(distanceKm * 3.5));
  const dispatchBufferMinutes = 3;
  const etaMin = Math.max(10, Math.round(prepMinutes + travelMinutes + dispatchBufferMinutes));
  const etaMax = etaMin + 7;

  return {
    prep_minutes: Math.round(prepMinutes),
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
    dispatch_buffer_minutes: dispatchBufferMinutes,
    eta_min_minutes: etaMin,
    eta_max_minutes: etaMax,
    basis: `Prep (${Math.round(prepMinutes)}m) + travel for ${distanceKm.toFixed(1)} km (${travelMinutes}m) + dispatch buffer (${dispatchBufferMinutes}m)`,
  };
}

/**
 * Distance-aware delivery fee calculation in integer paise.
 */
export function calculateDeliveryFeePaise(baseFeePaise: number, distanceKm: number): number {
  if (distanceKm <= 2.5) return baseFeePaise;
  const extraKm = Math.ceil(distanceKm - 2.5);
  return baseFeePaise + extraKm * 500; // +₹5 per extra km
}

/**
 * Server-authoritative pricing breakdown in integer paise.
 * Budget comparison ALWAYS uses final payable total_paise (never bare dish price).
 */
export function calculatePricingBreakdown(params: {
  subtotalPaise: number;
  deliveryFeeBasePaise: number;
  distanceKm: number;
  budgetPaise: number | null;
  discountPaise?: number;
}): PricingBreakdown {
  const { subtotalPaise, deliveryFeeBasePaise, distanceKm, budgetPaise, discountPaise = 0 } = params;

  if (subtotalPaise <= 0) {
    return {
      subtotal_paise: 0,
      delivery_fee_paise: 0,
      platform_fee_paise: 0,
      tax_paise: 0,
      discount_paise: 0,
      total_paise: 0,
      budget_paise: budgetPaise,
      within_budget: true,
      high_value_confirmation_required: false,
    };
  }

  const deliveryFeePaise = calculateDeliveryFeePaise(deliveryFeeBasePaise, distanceKm);
  const platformFeePaise = PLATFORM_FEE_PAISE;
  const taxPaise = Math.round(subtotalPaise * GST_RATE);
  const totalPaise = Math.max(0, subtotalPaise + deliveryFeePaise + platformFeePaise + taxPaise - discountPaise);

  return {
    subtotal_paise: subtotalPaise,
    delivery_fee_paise: deliveryFeePaise,
    platform_fee_paise: platformFeePaise,
    tax_paise: taxPaise,
    discount_paise: discountPaise,
    total_paise: totalPaise,
    budget_paise: budgetPaise,
    within_budget: budgetPaise === null ? true : totalPaise <= budgetPaise,
    high_value_confirmation_required: totalPaise > HIGH_VALUE_THRESHOLD_PAISE,
  };
}

/**
 * Estimate payable total for a single dish quantity (used in search filtering by total budget).
 */
export function estimateDishTotalPaise(
  dishPricePaise: number,
  restaurant: Pick<Restaurant, 'delivery_fee_base_paise'>,
  distanceKm: number,
  quantity = 1
): number {
  const pricing = calculatePricingBreakdown({
    subtotalPaise: dishPricePaise * quantity,
    deliveryFeeBasePaise: restaurant.delivery_fee_base_paise,
    distanceKm,
    budgetPaise: null,
  });
  return pricing.total_paise;
}
