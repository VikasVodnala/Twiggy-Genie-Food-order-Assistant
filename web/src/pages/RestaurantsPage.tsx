import { AlertCircle, Leaf, SlidersHorizontal, Star, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { COMMON_ALLERGENS, formatRupees, type RestaurantItem } from '../lib/types';

const CUISINES = ['Biryani', 'South Indian', 'North Indian', 'Pizza', 'Chinese', 'Healthy', 'Snacks', 'Desserts', 'Beverages'];

export function RestaurantsPage() {
  const { auth, selectedCity } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [results, setResults] = useState<RestaurantItem[]>([]);
  const [relaxedHint, setRelaxedHint] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const query = searchParams.get('query') ?? '';
  const cuisine = searchParams.get('cuisine') ?? '';
  const diet = searchParams.get('diet') ?? '';
  const maxPrice = searchParams.get('max_price_paise') ?? '';
  const maxEta = searchParams.get('max_eta_minutes') ?? '';
  const minRating = searchParams.get('min_rating') ?? '';
  const openNow = searchParams.get('open_now') === 'true';
  const excludeAllergens = searchParams.get('exclude_allergens') ?? '';
  const sort = searchParams.get('sort') ?? 'rating';

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
  };

  const clearAll = () => setSearchParams({});

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .searchRestaurants({
        city: selectedCity,
        query: query || undefined,
        cuisine: cuisine || undefined,
        diet: diet || undefined,
        max_price_paise: maxPrice ? Number(maxPrice) : undefined,
        max_eta_minutes: maxEta ? Number(maxEta) : undefined,
        min_rating: minRating ? Number(minRating) : undefined,
        open_now: openNow ? true : undefined,
        exclude_allergens: excludeAllergens || undefined,
        sort,
      })
      .then((res) => {
        if (!active) return;
        setResults(res.restaurants);
        setRelaxedHint(res.relaxed_hint);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load restaurants');
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [selectedCity, query, cuisine, diet, maxPrice, maxEta, minRating, openNow, excludeAllergens, sort, auth?.profile.diet, auth?.profile.allergens.join(',')]);

  const activeChips: Array<{ label: string; clear: () => void }> = [];
  if (query) activeChips.push({ label: `Search: "${query}"`, clear: () => updateParam('query', '') });
  if (cuisine) activeChips.push({ label: cuisine, clear: () => updateParam('cuisine', '') });
  if (diet) activeChips.push({ label: `Diet: ${diet.toUpperCase()}`, clear: () => updateParam('diet', '') });
  if (maxPrice) activeChips.push({ label: `Total ≤ ₹${Number(maxPrice) / 100}`, clear: () => updateParam('max_price_paise', '') });
  if (maxEta) activeChips.push({ label: `ETA ≤ ${maxEta}m`, clear: () => updateParam('max_eta_minutes', '') });
  if (minRating) activeChips.push({ label: `Rating ≥ ${minRating}`, clear: () => updateParam('min_rating', '') });
  if (openNow) activeChips.push({ label: 'Open now', clear: () => updateParam('open_now', '') });
  if (excludeAllergens) activeChips.push({ label: `No ${excludeAllergens}`, clear: () => updateParam('exclude_allergens', '') });

  const toggleAllergen = (id: string) => {
    const list = excludeAllergens ? excludeAllergens.split(',').filter(Boolean) : [];
    const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    updateParam('exclude_allergens', next.join(','));
  };

  const selectedAllergenList = excludeAllergens ? excludeAllergens.split(',').filter(Boolean) : [];

  const filterSidebarContent = (
    <div className="space-y-5 text-sm">
      <div>
        <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Search</label>
        <input
          type="search"
          value={query}
          onChange={(e) => updateParam('query', e.target.value)}
          placeholder="Dish or restaurant…"
          className="mt-1.5 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-2 text-sm outline-none focus:border-[#F05A28] focus:bg-white"
        />
      </div>

      <div>
        <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Diet</label>
        <select
          value={diet}
          onChange={(e) => updateParam('diet', e.target.value)}
          className="mt-1.5 w-full rounded-xl border border-[#F0E7E1] bg-white px-3 py-2 text-sm outline-none focus:border-[#F05A28]"
        >
          <option value="">Profile default ({auth?.profile.diet?.toUpperCase() ?? 'Any'})</option>
          <option value="veg">Vegetarian</option>
          <option value="jain">Jain-friendly (verified only)</option>
          <option value="eggetarian">Eggetarian</option>
          <option value="nonveg">Non-vegetarian</option>
        </select>
      </div>

      <div>
        <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Cuisine</label>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {CUISINES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateParam('cuisine', cuisine === c ? '' : c)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                cuisine === c
                  ? 'border-[#F05A28] bg-[#FFF0E9] text-[#C9431B]'
                  : 'border-[#F0E7E1] bg-white text-[#555B64] hover:border-[#F05A28]/40'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Max Total (₹)</label>
          <input
            type="number"
            min={50}
            step={50}
            value={maxPrice ? Number(maxPrice) / 100 : ''}
            onChange={(e) =>
              updateParam('max_price_paise', e.target.value ? String(Number(e.target.value) * 100) : '')
            }
            placeholder="e.g. 300"
            className="mt-1.5 w-full rounded-xl border border-[#F0E7E1] bg-white px-2.5 py-1.5 text-sm tabular-nums outline-none focus:border-[#F05A28]"
          />
        </div>
        <div>
          <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Max ETA (min)</label>
          <input
            type="number"
            min={10}
            max={120}
            step={5}
            value={maxEta}
            onChange={(e) => updateParam('max_eta_minutes', e.target.value)}
            placeholder="e.g. 30"
            className="mt-1.5 w-full rounded-xl border border-[#F0E7E1] bg-white px-2.5 py-1.5 text-sm tabular-nums outline-none focus:border-[#F05A28]"
          />
        </div>
      </div>

      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#F0E7E1] bg-[#FFFDFB] px-3 py-2">
        <span className="text-xs font-semibold text-[#202124]">Open restaurants only</span>
        <input
          type="checkbox"
          checked={openNow}
          onChange={(e) => updateParam('open_now', e.target.checked ? 'true' : '')}
          className="h-4 w-4 accent-[#F05A28]"
        />
      </label>

      <div>
        <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Exclude allergens</label>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {COMMON_ALLERGENS.slice(0, 7).map((a) => {
            const active = selectedAllergenList.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => toggleAllergen(a.id)}
                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                  active
                    ? 'border-[#C93636] bg-[#FEF1F1] text-[#A92626]'
                    : 'border-[#F0E7E1] bg-white text-[#555B64]'
                }`}
              >
                No {a.label}
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={clearAll}
        className="w-full rounded-xl border border-[#F0E7E1] py-2 text-xs font-semibold text-[#70757D] hover:text-[#202124]"
      >
        Clear all filters
      </button>
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#202124]">
            Restaurants in {selectedCity}
          </h1>
          <p className="mt-1 text-sm text-[#70757D] tabular-nums">
            {loading ? 'Searching…' : `${results.length} restaurant(s) found · server-backed filters`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFiltersOpen(!filtersOpen)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#F0E7E1] bg-white px-3 py-2 text-xs font-semibold text-[#202124] lg:hidden"
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filters
          </button>

          <select
            value={sort}
            onChange={(e) => updateParam('sort', e.target.value)}
            className="rounded-xl border border-[#F0E7E1] bg-white px-3 py-2 text-xs font-semibold text-[#202124] outline-none"
            aria-label="Sort restaurants"
          >
            <option value="rating">Sort: Top rated</option>
            <option value="eta">Sort: Fastest ETA</option>
            <option value="price_low">Sort: Lowest total price</option>
            <option value="name">Sort: Name (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Active filter chips */}
      {activeChips.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-2">
          {activeChips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={chip.clear}
              className="inline-flex items-center gap-1 rounded-full bg-[#FFF0E9] px-3 py-1 text-xs font-semibold text-[#C9431B]"
            >
              {chip.label}
              <X className="h-3 w-3" />
            </button>
          ))}
          <button
            type="button"
            onClick={clearAll}
            className="text-xs font-semibold text-[#70757D] hover:text-[#202124] hover:underline"
          >
            Clear all
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Desktop filter sidebar */}
        <aside className="hidden lg:col-span-3 lg:block">
          <div className="sticky top-20 rounded-2xl border border-[#F0E7E1] bg-white p-5">
            <h2 className="mb-4 text-sm font-bold text-[#202124]">Filters</h2>
            {filterSidebarContent}
          </div>
        </aside>

        {/* Mobile filter panel */}
        {filtersOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div className="absolute inset-0 bg-black/40" onClick={() => setFiltersOpen(false)} />
            <div className="relative z-10 h-full w-80 max-w-[90vw] overflow-y-auto bg-white p-5 shadow-2xl">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-bold">Filters</h2>
                <button type="button" onClick={() => setFiltersOpen(false)} aria-label="Close filters">
                  <X className="h-5 w-5" />
                </button>
              </div>
              {filterSidebarContent}
            </div>
          </div>
        )}

        {/* Results Grid */}
        <div className="lg:col-span-9">
          {error ? (
            <div className="rounded-2xl border border-[#C93636]/25 bg-[#FEF1F1] p-6 text-center">
              <AlertCircle className="mx-auto h-8 w-8 text-[#C93636]" />
              <p className="mt-2 text-sm font-semibold text-[#A92626]">{error}</p>
              <button
                type="button"
                onClick={() => setSearchParams(new URLSearchParams(searchParams))}
                className="mt-3 rounded-xl bg-[#C93636] px-4 py-2 text-xs font-semibold text-white"
              >
                Retry
              </button>
            </div>
          ) : loading ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-64 rounded-2xl skeleton" />
              ))}
            </div>
          ) : results.length === 0 ? (
            <div className="rounded-2xl border border-[#F0E7E1] bg-white p-10 text-center">
              <h3 className="text-lg font-bold text-[#202124]">No matching restaurants</h3>
              <p className="mx-auto mt-2 max-w-md text-sm text-[#70757D]">
                {relaxedHint ?? 'Try relaxing a non-safety filter such as budget, spice level, or ETA.'}
              </p>
              <button
                type="button"
                onClick={clearAll}
                className="mt-4 rounded-xl bg-[#F05A28] px-4 py-2 text-sm font-semibold text-white hover:bg-[#C9431B]"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {results.map((r) => (
                <Link
                  key={r.id}
                  to={`/restaurants/${encodeURIComponent(r.id)}`}
                  className={`group overflow-hidden rounded-2xl border border-[#F0E7E1] bg-white transition hover:border-[#F05A28]/40 hover:shadow-md ${
                    !r.is_open ? 'opacity-75' : ''
                  }`}
                >
                  <div className="relative h-40 overflow-hidden">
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
                      <h3 className="truncate text-sm font-bold text-[#202124]">{r.name}</h3>
                      {r.rating !== null && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#EBF7F0] px-1.5 py-0.5 text-xs font-bold text-[#196B42] tabular-nums">
                          <Star className="h-3 w-3 fill-current" />
                          {r.rating.toFixed(1)}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[#70757D]">{r.cuisines.join(' · ')}</p>
                    <p className="mt-2 line-clamp-2 text-xs text-[#555B64]">
                      {r.sample_dishes?.length
                        ? `${r.sample_dishes.length} compliant dish(es) starting ${formatRupees(
                            Math.min(...r.sample_dishes.map((d) => d.price_paise))
                          )}`
                        : `Delivery from ${formatRupees(r.delivery_fee_base_paise)}`}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
