import { ArrowRight, Clock, Leaf, Plus, ShieldCheck, Sparkles, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { formatRupees, type DishItem, type RestaurantItem } from '../lib/types';
import { AllergenNotice, DietaryBadge, SpiceBadge } from '../components/DietaryBadge';

const CUISINES = [
  { name: 'Biryani', image: '/images/biryani.jpg' },
  { name: 'South Indian', image: '/images/dosa.jpg' },
  { name: 'North Indian', image: '/images/paneer.jpg' },
  { name: 'Pizza', image: '/images/pizza.jpg' },
  { name: 'Chinese', image: '/images/noodles.jpg' },
  { name: 'Healthy', image: '/images/healthy.jpg' },
  { name: 'Desserts', image: '/images/dessert.jpg' },
];

const QUICK_FILTERS = [
  { label: 'Pure veg', query: '?diet=veg' },
  { label: 'Jain-friendly', query: '?diet=jain' },
  { label: 'Under ₹200', query: '?max_price_paise=20000' },
  { label: 'Under ₹300', query: '?max_price_paise=30000' },
  { label: 'Under 30 min', query: '?max_eta_minutes=30' },
  { label: 'Top rated', query: '?min_rating=4.6' },
];

export function HomePage() {
  const { auth, selectedCity, activeOrder, addToCart } = useApp();
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState('');
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [dishes, setDishes] = useState<DishItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api.searchRestaurants({ city: selectedCity, open_now: false }),
      api.getDishes({ city: selectedCity, popular: true, open_now: true, limit: 8 }),
    ])
      .then(([r, d]) => {
        if (!active) return;
        setRestaurants(r.restaurants);
        setDishes(d.dishes);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [selectedCity, auth?.profile.diet, auth?.profile.allergens.join(',')]);

  const handleAskGenie = (e: React.FormEvent) => {
    e.preventDefault();
    const q = prompt.trim();
    navigate(q ? `/genie?prompt=${encodeURIComponent(q)}` : '/genie');
  };

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-6 sm:py-8">
      {/* Hero with Ask Genie bar */}
      <section className="relative overflow-hidden rounded-3xl border border-[#F0E7E1] bg-white p-6 shadow-sm sm:p-10">
        <div className="grid items-center gap-8 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F0FC] px-3 py-1 text-xs font-semibold text-[#6C55C7]">
              <Sparkles className="h-3.5 w-3.5" />
              AI-Native Food Commerce · One Shared Cart
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold leading-tight tracking-tight text-[#202124] sm:text-5xl">
              What are you craving today?
            </h1>
            <p className="mt-3 max-w-xl text-sm text-[#70757D] sm:text-base">
              Browse verified menus or tell <strong className="text-[#6C55C7]">Genie</strong> your budget, spice level, ETA, and allergies — every order is checked on the server before confirmation.
            </p>

            <form onSubmit={handleAskGenie} className="mt-6 flex flex-col gap-2.5 sm:flex-row">
              <div className="relative flex-1">
                <Sparkles className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6C55C7]" />
                <input
                  type="text"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Spicy veg dinner under ₹300, no peanuts, in 30 mins…"
                  className="w-full rounded-xl border border-[#DDD5F3] bg-[#FAF8FE] py-3 pl-10 pr-4 text-sm text-[#202124] outline-none transition focus:border-[#6C55C7] focus:bg-white focus:ring-4 focus:ring-[#6C55C7]/10"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#6C55C7] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#5842B0]"
              >
                Ask Genie
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            {/* Quick filter chips */}
            <div className="mt-5 flex flex-wrap gap-2">
              {QUICK_FILTERS.map((f) => (
                <Link
                  key={f.label}
                  to={`/restaurants${f.query}`}
                  className="rounded-full border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-1.5 text-xs font-semibold text-[#3C4043] transition hover:border-[#F05A28]/40 hover:bg-[#FFF0E9] hover:text-[#C9431B]"
                >
                  {f.label}
                </Link>
              ))}
            </div>

            {auth && (
              <div className="mt-5 inline-flex flex-wrap items-center gap-2 rounded-xl border border-[#218653]/20 bg-[#F2FBF6] px-3 py-1.5 text-xs text-[#196B42]">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>
                  Guardrails active: <strong>{(auth.profile.diet ?? 'Any').toUpperCase()}</strong>
                  {auth.profile.allergens.length > 0 && ` · No ${auth.profile.allergens.join(', ')}`}
                  {' · '}Budget <strong>{formatRupees(auth.profile.default_budget_paise)}</strong>
                </span>
              </div>
            )}
          </div>

          <div className="relative hidden lg:col-span-5 lg:block">
            <div className="grid grid-cols-2 gap-3">
              <img
                src="/images/biryani.jpg"
                alt="Hyderabadi Veg Dum Biryani"
                className="h-48 w-full rounded-2xl object-cover shadow-md"
              />
              <img
                src="/images/dosa.jpg"
                alt="Crispy Ghee Roast Masala Dosa"
                className="mt-6 h-48 w-full rounded-2xl object-cover shadow-md"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Active Order Banner */}
      {activeOrder && (
        <Link
          to={`/orders?selected=${encodeURIComponent(activeOrder.id)}`}
          className="flex items-center justify-between rounded-2xl border border-[#218653]/25 bg-[#F2FBF6] p-4 transition hover:bg-[#E7F6EE]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#218653] text-white">
              <Clock className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-bold text-[#196B42]">
                Active order: {activeOrder.status.replace(/_/g, ' ')} (simulated)
              </p>
              <p className="text-xs text-[#196B42]/80 tabular-nums">
                {activeOrder.restaurant_name} · {formatRupees(activeOrder.total_paise)} · ETA {activeOrder.eta_min_minutes}–{activeOrder.eta_max_minutes} mins
              </p>
            </div>
          </div>
          <span className="text-xs font-bold text-[#196B42]">Track →</span>
        </Link>
      )}

      {/* Cuisine Shortcuts */}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold text-[#202124]">Browse by cuisine</h2>
          <Link to="/restaurants" className="text-xs font-semibold text-[#F05A28] hover:underline">
            View all
          </Link>
        </div>
        <div className="nice-scroll flex gap-3 overflow-x-auto pb-2">
          {CUISINES.map((c) => (
            <Link
              key={c.name}
              to={`/restaurants?cuisine=${encodeURIComponent(c.name)}`}
              className="group flex w-28 shrink-0 flex-col items-center rounded-2xl border border-[#F0E7E1] bg-white p-2.5 transition hover:border-[#F05A28]/40 hover:shadow-sm"
            >
              <img
                src={c.image}
                alt={c.name}
                className="h-16 w-16 rounded-full object-cover transition group-hover:scale-105"
              />
              <span className="mt-2 text-xs font-semibold text-[#202124]">{c.name}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* Restaurants near you */}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-[#202124]">Restaurants in {selectedCity}</h2>
            <p className="text-xs text-[#70757D]">
              ETAs computed from prep time + distance travel time + dispatch buffer
            </p>
          </div>
          <Link to="/restaurants" className="text-xs font-semibold text-[#F05A28] hover:underline">
            Filter & sort →
          </Link>
        </div>

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-64 rounded-2xl skeleton" />
            ))}
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {restaurants.map((r) => (
              <Link
                key={r.id}
                to={`/restaurants/${encodeURIComponent(r.id)}`}
                className={`group overflow-hidden rounded-2xl border border-[#F0E7E1] bg-white transition hover:border-[#F05A28]/35 hover:shadow-md ${
                  !r.is_open ? 'opacity-75' : ''
                }`}
              >
                <div className="relative h-44 overflow-hidden">
                  <img
                    src={r.image_url}
                    alt={r.name}
                    className={`h-full w-full object-cover transition duration-300 group-hover:scale-105 ${
                      !r.is_open ? 'grayscale' : ''
                    }`}
                  />
                  <div className="absolute left-3 top-3 flex gap-1.5">
                    {!r.is_open ? (
                      <span className="rounded-lg bg-[#202124]/85 px-2 py-0.5 text-[11px] font-bold text-white">
                        CLOSED
                      </span>
                    ) : r.is_pure_veg ? (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#218653] px-2 py-0.5 text-[11px] font-bold text-white">
                        <Leaf className="h-3 w-3" /> PURE VEG
                      </span>
                    ) : null}
                  </div>
                  <div className="absolute bottom-2.5 right-2.5 rounded-lg bg-white/95 px-2 py-0.5 text-xs font-bold text-[#202124] shadow tabular-nums">
                    {r.eta.eta_min_minutes}–{r.eta.eta_max_minutes} min
                  </div>
                </div>
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="truncate text-base font-bold text-[#202124]">{r.name}</h3>
                    {r.rating !== null && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#EBF7F0] px-1.5 py-0.5 text-xs font-bold text-[#196B42] tabular-nums">
                        <Star className="h-3 w-3 fill-current" />
                        {r.rating.toFixed(1)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[#70757D]">{r.cuisines.join(' · ')}</p>
                  <div className="mt-3 flex items-center justify-between border-t border-[#F6EFEA] pt-2.5 text-xs text-[#70757D] tabular-nums">
                    <span>Delivery from {formatRupees(r.delivery_fee_base_paise)}</span>
                    {r.is_jain_available && (
                      <span className="font-semibold text-[#218653]">Jain options</span>
                    )}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Popular dishes */}
      {dishes.length > 0 && (
        <section>
          <h2 className="mb-4 text-xl font-bold text-[#202124]">Popular dishes</h2>
          <div className="nice-scroll flex gap-4 overflow-x-auto pb-2">
            {dishes.map((d) => (
              <div
                key={d.id}
                className="flex w-64 shrink-0 flex-col overflow-hidden rounded-2xl border border-[#F0E7E1] bg-white"
              >
                <img src={d.image_url} alt={d.name} className="h-32 w-full object-cover" />
                <div className="flex flex-1 flex-col p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <DietaryBadge
                      isVeg={d.is_veg}
                      containsEgg={d.contains_egg}
                      isJainFriendly={d.is_jain_friendly}
                    />
                    <SpiceBadge level={d.spice_level} />
                  </div>
                  <h3 className="mt-2 line-clamp-1 text-sm font-bold text-[#202124]">{d.name}</h3>
                  <p className="text-[11px] text-[#70757D]">{d.restaurant_name}</p>
                  <div className="mt-2">
                    <AllergenNotice
                      contains={d.allergens_contains}
                      mayContain={d.allergens_may_contain}
                      status={d.allergen_data_status}
                      compact
                    />
                  </div>
                  <div className="mt-auto flex items-center justify-between pt-3">
                    <div>
                      <span className="text-sm font-bold text-[#202124] tabular-nums">
                        {formatRupees(d.price_paise)}
                      </span>
                      {d.estimated_total_paise && (
                        <p className="text-[10px] text-[#70757D] tabular-nums">
                          ~{formatRupees(d.estimated_total_paise)} total
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={d.eligible === false}
                      onClick={() => void addToCart(d.id, 1)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#F05A28] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#C9431B] disabled:cursor-not-allowed disabled:bg-[#E0D6CE] disabled:text-[#70757D]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {d.eligible === false ? 'Blocked' : 'Add'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
