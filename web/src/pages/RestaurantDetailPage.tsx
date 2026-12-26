import { ArrowLeft, Clock, Leaf, Minus, Plus, Search, ShieldAlert, Star, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AllergenNotice, DietaryBadge, SpiceBadge } from '../components/DietaryBadge';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { formatRupees, type DishItem, type RestaurantItem } from '../lib/types';

export function RestaurantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { auth, cart, addToCart, updateCartQty, removeCartItem } = useApp();
  const [restaurant, setRestaurant] = useState<RestaurantItem | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [dishes, setDishes] = useState<DishItem[]>([]);
  const [activeCategory, setActiveCategory] = useState('All');
  const [menuQuery, setMenuQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedDish, setSelectedDish] = useState<DishItem | null>(null);
  const [drawerQty, setDrawerQty] = useState(1);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    api
      .getMenu(id, activeCategory === 'All' ? undefined : activeCategory, menuQuery || undefined)
      .then((res) => {
        if (!active) return;
        setRestaurant(res.restaurant);
        setCategories(res.categories);
        setDishes(res.dishes);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [id, activeCategory, menuQuery, auth?.profile.diet, auth?.profile.allergens.join(',')]);

  const getCartItem = (dishId: string) => cart?.items.find((i) => i.dish_id === dishId);

  if (loading && !restaurant) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-8">
        <div className="h-52 rounded-3xl skeleton" />
        <div className="h-24 rounded-2xl skeleton" />
        <div className="h-24 rounded-2xl skeleton" />
      </div>
    );
  }

  if (!restaurant) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h2 className="text-xl font-bold">Restaurant not found</h2>
        <Link to="/restaurants" className="mt-4 inline-block text-sm font-semibold text-[#F05A28]">
          ← Back to restaurants
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Link
        to="/restaurants"
        className="mb-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#70757D] hover:text-[#202124]"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to restaurants
      </Link>

      {/* Restaurant Header */}
      <div className="overflow-hidden rounded-3xl border border-[#F0E7E1] bg-white shadow-sm">
        <div className="grid sm:grid-cols-12">
          <div className="relative h-48 sm:col-span-4 sm:h-auto">
            <img
              src={restaurant.image_url}
              alt={restaurant.name}
              className={`h-full w-full object-cover ${!restaurant.is_open ? 'grayscale' : ''}`}
            />
            {!restaurant.is_open && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                <span className="rounded-xl bg-[#202124] px-3 py-1.5 text-xs font-bold text-white">
                  CLOSED · NOT ACCEPTING ORDERS
                </span>
              </div>
            )}
          </div>
          <div className="p-5 sm:col-span-8 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h1 className="font-display text-2xl font-extrabold text-[#202124] sm:text-3xl">
                  {restaurant.name}
                </h1>
                <p className="mt-1 text-sm text-[#70757D]">{restaurant.cuisines.join(' · ')}</p>
              </div>
              {restaurant.rating !== null && (
                <div className="inline-flex items-center gap-1 rounded-xl bg-[#EBF7F0] px-2.5 py-1 text-sm font-bold text-[#196B42] tabular-nums">
                  <Star className="h-4 w-4 fill-current" />
                  {restaurant.rating.toFixed(1)}
                  <span className="text-xs font-normal text-[#196B42]/75">({restaurant.rating_count})</span>
                </div>
              )}
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#555B64]">{restaurant.description}</p>

            {restaurant.untrusted_content_flagged && (
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#B7791F]/35 bg-[#FFF8EB] px-2.5 py-1 text-[11px] font-semibold text-[#925C0D]">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                Untrusted instruction-like text detected in restaurant description — ignored by policy engine.
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-3 text-xs text-[#555B64] tabular-nums">
              <span className="inline-flex items-center gap-1 rounded-lg bg-[#FFF9F5] px-2.5 py-1 font-medium">
                <Clock className="h-3.5 w-3.5 text-[#F05A28]" />
                {restaurant.eta.eta_min_minutes}–{restaurant.eta.eta_max_minutes} mins ({restaurant.eta.distance_km.toFixed(1)} km)
              </span>
              <span className="rounded-lg bg-[#FFF9F5] px-2.5 py-1 font-medium">
                Delivery base {formatRupees(restaurant.delivery_fee_base_paise)}
              </span>
              <span className="rounded-lg bg-[#FFF9F5] px-2.5 py-1 font-medium">
                Min order {formatRupees(restaurant.min_order_paise)}
              </span>
              {restaurant.is_pure_veg && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-[#EBF7F0] px-2.5 py-1 font-semibold text-[#196B42]">
                  <Leaf className="h-3.5 w-3.5" /> Pure Veg
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Menu search + category tabs */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="nice-scroll flex gap-1.5 overflow-x-auto pb-1">
          {['All', ...categories].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setActiveCategory(cat)}
              className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                activeCategory === cat
                  ? 'bg-[#202124] text-white'
                  : 'border border-[#F0E7E1] bg-white text-[#555B64] hover:border-[#F05A28]/40'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#70757D]" />
          <input
            type="search"
            value={menuQuery}
            onChange={(e) => setMenuQuery(e.target.value)}
            placeholder="Search menu…"
            className="w-full rounded-xl border border-[#F0E7E1] bg-white py-1.5 pl-9 pr-3 text-xs outline-none focus:border-[#F05A28] sm:w-52"
          />
        </div>
      </div>

      {/* Dishes List */}
      <div className="mt-4 space-y-3">
        {dishes.map((dish) => {
          const ci = getCartItem(dish.id);
          const blocked = !restaurant.is_open || !dish.is_available || dish.eligible === false;

          return (
            <div
              key={dish.id}
              className={`flex flex-col gap-4 rounded-2xl border p-4 transition sm:flex-row ${
                blocked
                  ? 'border-[#EDE4DD] bg-[#FAF7F4]'
                  : 'border-[#F0E7E1] bg-white hover:border-[#F05A28]/35'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setSelectedDish(dish);
                  setDrawerQty(1);
                }}
                className="relative h-28 w-full shrink-0 overflow-hidden rounded-xl sm:h-28 sm:w-32"
              >
                <img
                  src={dish.image_url}
                  alt={dish.name}
                  className={`h-full w-full object-cover ${blocked ? 'opacity-65 grayscale-[40%]' : ''}`}
                />
              </button>

              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center gap-2">
                  <DietaryBadge
                    isVeg={dish.is_veg}
                    containsEgg={dish.contains_egg}
                    isJainFriendly={dish.is_jain_friendly}
                  />
                  <SpiceBadge level={dish.spice_level} />
                  <span className="text-[11px] text-[#70757D] tabular-nums">
                    Prep {dish.prep_time_minutes}m
                  </span>
                  {!dish.is_available && (
                    <span className="rounded bg-[#202124] px-1.5 py-0.5 text-[10px] font-bold text-white">
                      UNAVAILABLE
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedDish(dish);
                    setDrawerQty(1);
                  }}
                  className="mt-1.5 text-left text-base font-bold text-[#202124] hover:text-[#F05A28]"
                >
                  {dish.name}
                </button>
                <p className="mt-1 line-clamp-2 text-xs text-[#555B64]">{dish.description}</p>

                <div className="mt-2">
                  <AllergenNotice
                    contains={dish.allergens_contains}
                    mayContain={dish.allergens_may_contain}
                    status={dish.allergen_data_status}
                  />
                </div>

                {blocked && dish.rejection_reasons && dish.rejection_reasons.length > 0 && (
                  <p className="mt-2 text-xs font-medium text-[#A92626]">
                    {dish.rejection_reasons[0]}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 sm:w-32 sm:flex-col sm:items-end sm:justify-center">
                <div className="sm:text-right">
                  <p className="text-base font-extrabold text-[#202124] tabular-nums">
                    {formatRupees(dish.price_paise)}
                  </p>
                  {dish.estimated_total_paise && (
                    <p className="text-[11px] text-[#70757D] tabular-nums">
                      ~{formatRupees(dish.estimated_total_paise)} incl. fees
                    </p>
                  )}
                </div>

                {ci ? (
                  <div className="inline-flex items-center rounded-xl border border-[#F05A28]/40 bg-[#FFF0E9]">
                    <button
                      type="button"
                      onClick={() =>
                        ci.quantity <= 1
                          ? void removeCartItem(ci.id)
                          : void updateCartQty(ci.id, ci.quantity - 1)
                      }
                      className="flex h-9 w-9 items-center justify-center text-[#C9431B]"
                      aria-label={`Remove one ${dish.name}`}
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="min-w-[24px] text-center text-sm font-bold text-[#C9431B] tabular-nums">
                      {ci.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => void updateCartQty(ci.id, ci.quantity + 1)}
                      className="flex h-9 w-9 items-center justify-center text-[#C9431B]"
                      aria-label={`Add one more ${dish.name}`}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => void addToCart(dish.id, 1)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#F05A28] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#C9431B] disabled:cursor-not-allowed disabled:bg-[#DDD4CD] disabled:text-[#6B7280]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {blocked ? 'Unavailable' : 'Add'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Dish Details Drawer */}
      {selectedDish && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setSelectedDish(null)} />
          <div className="relative z-10 flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-2xl">
            <div className="relative h-60 shrink-0">
              <img src={selectedDish.image_url} alt={selectedDish.name} className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => setSelectedDish(null)}
                className="absolute right-3 top-3 rounded-full bg-white/95 p-2 shadow"
                aria-label="Close dish details"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-1 flex-col p-5">
              <div className="flex flex-wrap gap-2">
                <DietaryBadge
                  isVeg={selectedDish.is_veg}
                  containsEgg={selectedDish.contains_egg}
                  isJainFriendly={selectedDish.is_jain_friendly}
                />
                <SpiceBadge level={selectedDish.spice_level} />
              </div>
              <h2 className="mt-2.5 text-xl font-bold text-[#202124]">{selectedDish.name}</h2>
              <p className="mt-2 text-sm text-[#555B64]">{selectedDish.description}</p>

              <div className="mt-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Allergen disclosure</h3>
                <div className="mt-1.5">
                  <AllergenNotice
                    contains={selectedDish.allergens_contains}
                    mayContain={selectedDish.allergens_may_contain}
                    status={selectedDish.allergen_data_status}
                  />
                </div>
              </div>

              <div className="mt-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Ingredients</h3>
                <p className="mt-1 text-xs text-[#555B64]">
                  {selectedDish.ingredients_summary ?? 'Ingredient list not provided by restaurant.'}
                </p>
              </div>

              <div className="mt-4 rounded-xl bg-[#FFF9F5] p-3 text-xs text-[#555B64]">
                <p>
                  <strong>Jain status:</strong>{' '}
                  {selectedDish.is_jain_friendly === true
                    ? 'Explicitly verified Jain-friendly'
                    : selectedDish.is_jain_friendly === false
                      ? 'Not Jain-friendly'
                      : 'Unverified — never assumed Jain-safe'}
                </p>
              </div>

              <div className="mt-auto pt-6">
                <div className="flex items-center gap-3">
                  <div className="inline-flex items-center rounded-xl border border-[#F0E7E1]">
                    <button
                      type="button"
                      onClick={() => setDrawerQty(Math.max(1, drawerQty - 1))}
                      className="px-3 py-2 text-[#555B64]"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="min-w-[28px] text-center text-sm font-bold tabular-nums">{drawerQty}</span>
                    <button
                      type="button"
                      onClick={() => setDrawerQty(Math.min(20, drawerQty + 1))}
                      className="px-3 py-2 text-[#F05A28]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={!restaurant.is_open || !selectedDish.is_available || selectedDish.eligible === false}
                    onClick={async () => {
                      const ok = await addToCart(selectedDish.id, drawerQty);
                      if (ok) setSelectedDish(null);
                    }}
                    className="flex-1 rounded-xl bg-[#F05A28] py-2.5 text-sm font-semibold text-white hover:bg-[#C9431B] disabled:cursor-not-allowed disabled:bg-[#DDD4CD] disabled:text-[#6B7280]"
                  >
                    Add · {formatRupees(selectedDish.price_paise * drawerQty)}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
