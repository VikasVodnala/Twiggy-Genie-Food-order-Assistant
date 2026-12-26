import { ShieldCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { COMMON_ALLERGENS, SUPPORTED_CITIES, type DietType } from '../lib/types';

export function LoginPage() {
  const { setSession, toast } = useApp();
  const navigate = useNavigate();
  const [email, setEmail] = useState('demo@twiggygenie.app');
  const [password, setPassword] = useState('twiggy1234');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { token, auth } = await api.login(email, password);
      await setSession(token, auth);
      toast(`Welcome back, ${auth.user.name}!`, 'success');
      navigate('/genie');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Login failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="rounded-3xl border border-[#F0E7E1] bg-white p-7 shadow-sm">
        <div className="flex items-center gap-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F05A28] text-white">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#202124]">Sign in</h1>
            <p className="text-xs text-[#70757D]">Access your shared cart & Genie AI</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="text-xs font-bold text-[#555B64]">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3.5 py-2.5 text-sm outline-none focus:border-[#F05A28] focus:bg-white"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-[#555B64]">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3.5 py-2.5 text-sm outline-none focus:border-[#F05A28] focus:bg-white"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#F05A28] py-2.5 text-sm font-semibold text-white transition hover:bg-[#C9431B] disabled:opacity-60"
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="mt-4 rounded-xl bg-[#F3F0FC] p-3 text-xs text-[#4B3B96]">
          Demo account pre-filled: <strong>demo@twiggygenie.app</strong> / <strong>twiggy1234</strong> (Vegetarian, no peanuts, Hyderabad).
        </div>

        <p className="mt-5 text-center text-xs text-[#70757D]">
          New to Twiggy Genie?{' '}
          <Link to="/signup" className="font-semibold text-[#F05A28] hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}

export function SignupPage() {
  const { setSession, toast } = useApp();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('Hyderabad');
  const [diet, setDiet] = useState<DietType | null>(null); // NEVER silently defaulted to veg!
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(400);
  const [area, setArea] = useState('Banjara Hills');
  const [line1, setLine1] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (id: string) =>
    setAllergens((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!diet) {
      toast('Please select your dietary preference explicitly so safety checks work accurately.', 'error');
      return;
    }
    setLoading(true);
    try {
      const { token, auth } = await api.signup({
        name,
        email,
        password,
        city,
        diet,
        allergens,
        defaultBudgetRupees: budget,
        address: { label: 'Home', line1: line1 || `${area}, ${city}`, area, pincode: '500034' },
      });
      await setSession(token, auth);
      toast('Account created with active safety guardrails!', 'success');
      navigate('/genie');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Signup failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="rounded-3xl border border-[#F0E7E1] bg-white p-7 shadow-sm">
        <h1 className="font-display text-2xl font-extrabold text-[#202124]">Create your Twiggy Genie profile</h1>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-[#70757D]">
          <ShieldCheck className="h-4 w-4 text-[#218653]" />
          We ask for diet & allergens once so backend guardrails protect every browse and AI order.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-bold text-[#555B64]">Full name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-2 text-sm outline-none focus:border-[#F05A28] focus:bg-white"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#555B64]">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#F0E7E1] bg-white px-3 py-2 text-sm outline-none focus:border-[#F05A28]"
              >
                {SUPPORTED_CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-bold text-[#555B64]">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-2 text-sm outline-none focus:border-[#F05A28] focus:bg-white"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#555B64]">Password (min 6 chars)</label>
              <input
                type="password"
                minLength={6}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-2 text-sm outline-none focus:border-[#F05A28] focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-[#555B64]">Diet (required — never assumed)</label>
            <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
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
                  className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    diet === opt.id
                      ? 'border-[#F05A28] bg-[#FFF0E9] text-[#C9431B]'
                      : 'border-[#F0E7E1] bg-white text-[#555B64]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-[#555B64]">Allergens to exclude</label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {COMMON_ALLERGENS.map((a) => {
                const active = allergens.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggleAllergen(a.id)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                      active
                        ? 'border-[#C93636] bg-[#FEF1F1] text-[#A92626]'
                        : 'border-[#F0E7E1] bg-white text-[#555B64]'
                    }`}
                  >
                    {a.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-[#555B64]">Delivery address</label>
              <input
                placeholder="Flat, Street, Landmark"
                value={line1}
                onChange={(e) => setLine1(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-2 text-sm outline-none focus:border-[#F05A28]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#555B64]">Budget (₹)</label>
              <input
                type="number"
                min={100}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-[#F0E7E1] bg-white px-3 py-2 text-sm tabular-nums outline-none focus:border-[#F05A28]"
              />
            </div>
          </div>
          <input
            placeholder="Area / Locality"
            value={area}
            onChange={(e) => setArea(e.target.value)}
            className="w-full rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-3 py-2 text-sm outline-none focus:border-[#F05A28]"
          />

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#F05A28] py-2.5 text-sm font-semibold text-white transition hover:bg-[#C9431B] disabled:opacity-60"
          >
            {loading ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-[#70757D]">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-[#F05A28] hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
