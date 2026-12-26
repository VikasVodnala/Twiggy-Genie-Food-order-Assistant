import { LogOut, MapPin, Plus, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { COMMON_ALLERGENS, SUPPORTED_CITIES, type DietType } from '../lib/types';

export function ProfilePage() {
  const { auth, refreshAuth, refreshCart, logout, toast } = useApp();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [city, setCity] = useState('Hyderabad');
  const [diet, setDiet] = useState<DietType | ''>('');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [otherAllergen, setOtherAllergen] = useState('');
  const [budgetRupees, setBudgetRupees] = useState(500);
  const [saving, setSaving] = useState(false);

  const [showAddressForm, setShowAddressForm] = useState(false);
  const [addrLabel, setAddrLabel] = useState('Office');
  const [addrLine1, setAddrLine1] = useState('');
  const [addrArea, setAddrArea] = useState('');
  const [addrPin, setAddrPin] = useState('');

  useEffect(() => {
    if (!auth) return;
    setName(auth.user.name);
    setCity(auth.profile.city);
    setDiet(auth.profile.diet ?? '');
    setAllergens(auth.profile.allergens);
    setBudgetRupees(Math.round(auth.profile.default_budget_paise / 100));
  }, [auth]);

  if (!auth) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-2xl font-bold text-[#202124]">Profile & Safety Settings</h1>
        <p className="mt-2 text-sm text-[#70757D]">
          Sign in to manage your diet, allergens, budget, and delivery addresses.
        </p>
        <Link
          to="/login"
          className="mt-5 inline-block rounded-xl bg-[#F05A28] px-5 py-2.5 text-sm font-semibold text-white"
        >
          Sign in
        </Link>
      </div>
    );
  }

  const toggleAllergen = (id: string) => {
    setAllergens((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const mergedAllergens = otherAllergen.trim()
        ? Array.from(new Set([...allergens, ...otherAllergen.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)]))
        : allergens;
      await api.updateProfile({
        name,
        city,
        diet: diet || null,
        allergens: mergedAllergens,
        default_budget_paise: Math.max(50, budgetRupees) * 100,
      });
      setOtherAllergen('');
      await Promise.all([refreshAuth(), refreshCart()]);
      toast('Profile saved. Your cart has been revalidated against updated safety rules.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.addAddress({
        label: addrLabel,
        line1: addrLine1,
        area: addrArea,
        city,
        pincode: addrPin,
        is_default: true,
      });
      setAddrLine1('');
      setAddrArea('');
      setAddrPin('');
      setShowAddressForm(false);
      await refreshAuth();
      toast('Address saved and set as default.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save address.', 'error');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-[#202124]">Profile & Guardrails</h1>
          <p className="text-xs text-[#70757D]">
            Changing diet or allergens immediately invalidates old order previews and revalidates your cart.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            await logout();
            navigate('/');
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#F0E7E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#C93636] hover:bg-[#FEF1F1]"
        >
          <LogOut className="h-4 w-4" />
          Sign out
        </button>
      </div>

      <form onSubmit={handleSave} className="space-y-5 rounded-3xl border border-[#F0E7E1] bg-white p-6 shadow-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Full name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-2 text-sm outline-none focus:border-[#F05A28] focus:bg-white"
            />
          </div>
          <div>
            <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">City</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#F0E7E1] bg-white px-3 py-2 text-sm outline-none focus:border-[#F05A28]"
            >
              {SUPPORTED_CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Dietary preference</label>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { id: 'veg', label: 'Vegetarian' },
              { id: 'jain', label: 'Jain' },
              { id: 'eggetarian', label: 'Eggetarian' },
              { id: 'nonveg', label: 'Non-veg' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDiet(opt.id as DietType)}
                className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                  diet === opt.id
                    ? 'border-[#F05A28] bg-[#FFF0E9] text-[#C9431B]'
                    : 'border-[#F0E7E1] bg-white text-[#555B64] hover:border-[#F05A28]/40'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">
            Allergens to strictly block
          </label>
          <p className="mt-0.5 text-xs text-[#70757D]">
            Dishes containing, potentially containing, or missing allergen metadata will be blocked by the backend.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {COMMON_ALLERGENS.map((a) => {
              const active = allergens.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => toggleAllergen(a.id)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'border-[#C93636] bg-[#FEF1F1] text-[#A92626]'
                      : 'border-[#F0E7E1] bg-white text-[#555B64] hover:border-[#C93636]/40'
                  }`}
                >
                  {active ? '✕ ' : ''}
                  {a.label}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={otherAllergen}
            onChange={(e) => setOtherAllergen(e.target.value)}
            placeholder="Other allergens (comma separated, optional)"
            className="mt-2.5 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-2 text-xs outline-none focus:border-[#F05A28] focus:bg-white"
          />
        </div>

        <div className="max-w-xs">
          <label className="text-xs font-bold uppercase tracking-wide text-[#70757D]">
            Default payable budget (₹)
          </label>
          <input
            type="number"
            min={50}
            max={20000}
            step={50}
            value={budgetRupees}
            onChange={(e) => setBudgetRupees(Number(e.target.value))}
            className="mt-1.5 w-full rounded-xl border border-[#F0E7E1] bg-white px-3 py-2 text-sm tabular-nums outline-none focus:border-[#F05A28]"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-[#F05A28] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#C9431B] disabled:opacity-60"
        >
          <ShieldCheck className="h-4 w-4" />
          {saving ? 'Saving & revalidating…' : 'Save safety preferences'}
        </button>
      </form>

      {/* Saved Addresses */}
      <div className="rounded-3xl border border-[#F0E7E1] bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[#202124]">Saved delivery addresses</h2>
          <button
            type="button"
            onClick={() => setShowAddressForm(!showAddressForm)}
            className="inline-flex items-center gap-1 rounded-xl border border-[#F0E7E1] px-3 py-1.5 text-xs font-semibold text-[#F05A28] hover:bg-[#FFF0E9]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add address
          </button>
        </div>

        <div className="mt-4 space-y-2.5">
          {auth.addresses.map((addr) => (
            <div key={addr.id} className="flex items-start gap-3 rounded-xl border border-[#F0E7E1] bg-[#FFFDFB] p-3">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#F05A28]" />
              <div className="text-xs">
                <p className="font-bold text-[#202124]">
                  {addr.label}{' '}
                  {addr.is_default && (
                    <span className="ml-1 rounded bg-[#EBF7F0] px-1.5 py-0.5 text-[10px] font-bold text-[#196B42]">
                      DEFAULT
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-[#555B64]">
                  {addr.line1}, {addr.area}, {addr.city} — {addr.pincode}
                </p>
              </div>
            </div>
          ))}
        </div>

        {showAddressForm && (
          <form onSubmit={handleAddAddress} className="mt-4 grid gap-3 border-t border-[#F0E7E1] pt-4 sm:grid-cols-2">
            <input
              required
              placeholder="Label (Home / Work)"
              value={addrLabel}
              onChange={(e) => setAddrLabel(e.target.value)}
              className="rounded-xl border border-[#F0E7E1] px-3 py-2 text-xs outline-none focus:border-[#F05A28]"
            />
            <input
              required
              placeholder="Pincode"
              value={addrPin}
              onChange={(e) => setAddrPin(e.target.value)}
              className="rounded-xl border border-[#F0E7E1] px-3 py-2 text-xs outline-none focus:border-[#F05A28]"
            />
            <input
              required
              placeholder="Street address / Flat no."
              value={addrLine1}
              onChange={(e) => setAddrLine1(e.target.value)}
              className="rounded-xl border border-[#F0E7E1] px-3 py-2 text-xs outline-none focus:border-[#F05A28] sm:col-span-2"
            />
            <input
              required
              placeholder="Area / Neighbourhood"
              value={addrArea}
              onChange={(e) => setAddrArea(e.target.value)}
              className="rounded-xl border border-[#F0E7E1] px-3 py-2 text-xs outline-none focus:border-[#F05A28]"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#202124] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3A3D42]"
            >
              Save address
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
