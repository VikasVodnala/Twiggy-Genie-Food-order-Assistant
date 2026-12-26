import {
  CheckCircle2,
  ClipboardList,
  Compass,
  Home,
  MapPin,
  Search,
  ShoppingBag,
  Sparkles,
  User,
  X,
  AlertCircle,
  Info,
} from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { SUPPORTED_CITIES } from '../lib/types';
import { CartPanel } from './CartPanel';
import { OrderPreviewModal } from './OrderPreviewModal';

export function AppLayout() {
  const {
    auth,
    cart,
    activeOrder,
    cartDrawerOpen,
    setCartDrawerOpen,
    preview,
    setPreview,
    selectedCity,
    setSelectedCity,
    refreshCart,
    refreshActiveOrder,
    toast,
    toasts,
    dismissToast,
    replacePrompt,
    confirmReplaceRestaurant,
    cancelReplaceRestaurant,
  } = useApp();
  const navigate = useNavigate();
  const [searchText, setSearchText] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [placingOrder, setPlacingOrder] = useState(false);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchText.trim();
    navigate(q ? `/restaurants?query=${encodeURIComponent(q)}` : '/restaurants');
  };

  const handleOpenPreview = async () => {
    setPreviewLoading(true);
    try {
      const p = await api.previewOrder();
      setPreview(p);
      setCartDrawerOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to preview order.', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmOrder = async (highValueConfirmed: boolean) => {
    if (!preview) return;
    setPlacingOrder(true);
    try {
      const order = await api.placeOrder({
        confirmation_id: preview.confirmation_id,
        idempotency_key: `web_${preview.confirmation_id}`,
        high_value_confirmed: highValueConfirmed,
      });
      setPreview(null);
      await Promise.all([refreshCart(), refreshActiveOrder()]);
      toast(`Order ${order.id} placed!`, 'success');
      navigate(`/orders?selected=${encodeURIComponent(order.id)}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Order placement failed.', 'error');
    } finally {
      setPlacingOrder(false);
    }
  };

  const navItems = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/restaurants', label: 'Restaurants', icon: Compass, end: false },
    { to: '/genie', label: 'Genie', icon: Sparkles, end: false, isAi: true },
    { to: '/orders', label: 'Orders', icon: ClipboardList, end: false },
    { to: '/profile', label: 'Profile', icon: User, end: false },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-[#FFF9F5] pb-16 md:pb-0">
      {/* Persistent Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#F0E7E1] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4">
          {/* Brand + City */}
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2 shrink-0">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F05A28] text-white shadow-sm">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="hidden sm:block">
                <span className="font-display text-lg font-extrabold tracking-tight text-[#202124]">
                  Twiggy <span className="text-[#6C55C7]">Genie</span>
                </span>
              </div>
            </Link>

            <label className="flex items-center gap-1 rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] px-2.5 py-1.5 text-xs font-medium text-[#202124]">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#F05A28]" />
              <select
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                className="bg-transparent text-xs font-semibold outline-none"
                aria-label="Select city"
              >
                {SUPPORTED_CITIES.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Main navigation">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition ${
                    isActive
                      ? item.isAi
                        ? 'bg-[#F3F0FC] text-[#6C55C7]'
                        : 'bg-[#FFF0E9] text-[#F05A28]'
                      : 'text-[#555B64] hover:bg-[#FAF4F0] hover:text-[#202124]'
                  }`
                }
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </NavLink>
            ))}
          </nav>

          {/* Search + Active Order + Cart + Account */}
          <div className="flex items-center gap-2">
            <form onSubmit={handleSearch} className="relative hidden md:block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#70757D]" />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search biryani, dosa, Jain…"
                className="w-48 rounded-xl border border-[#F0E7E1] bg-[#FFF9F5] py-1.5 pl-9 pr-3 text-sm outline-none transition focus:w-60 focus:border-[#F05A28] focus:bg-white lg:w-56"
              />
            </form>

            {activeOrder && (
              <Link
                to={`/orders?selected=${encodeURIComponent(activeOrder.id)}`}
                className="hidden items-center gap-1.5 rounded-xl border border-[#218653]/30 bg-[#EBF7F0] px-2.5 py-1.5 text-xs font-semibold text-[#196B42] sm:inline-flex"
              >
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#218653]" />
                {activeOrder.status.replace(/_/g, ' ')}
              </Link>
            )}

            <button
              type="button"
              onClick={() => setCartDrawerOpen(true)}
              className="relative inline-flex items-center gap-1.5 rounded-xl border border-[#F0E7E1] bg-white px-3 py-1.5 text-sm font-semibold text-[#202124] transition hover:border-[#F05A28]/40"
              aria-label="Open cart"
            >
              <ShoppingBag className="h-4 w-4 text-[#F05A28]" />
              <span className="hidden sm:inline">Cart</span>
              {cart && cart.item_count > 0 && (
                <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#F05A28] px-1 text-[11px] font-bold text-white tabular-nums">
                  {cart.item_count}
                </span>
              )}
            </button>

            {auth ? (
              <Link
                to="/profile"
                className="hidden h-9 w-9 items-center justify-center rounded-xl border border-[#F0E7E1] bg-[#FFF0E9] text-sm font-bold text-[#F05A28] md:flex"
                title={auth.user.name}
                aria-label="Profile"
              >
                {auth.user.name.slice(0, 1).toUpperCase()}
              </Link>
            ) : (
              <Link
                to="/login"
                className="rounded-xl bg-[#F05A28] px-3.5 py-1.5 text-sm font-semibold text-white transition hover:bg-[#C9431B]"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        <Outlet />
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        className="fixed bottom-0 left-0 right-0 z-30 flex h-16 items-center justify-around border-t border-[#F0E7E1] bg-white/95 backdrop-blur-md md:hidden"
        aria-label="Mobile navigation"
      >
        {[
          { to: '/', label: 'Home', icon: Home, end: true },
          { to: '/restaurants', label: 'Search', icon: Search, end: false },
          { to: '/genie', label: 'Genie', icon: Sparkles, end: false, isAi: true },
          { to: '/orders', label: 'Orders', icon: ClipboardList, end: false },
          { to: '/profile', label: 'Profile', icon: User, end: false },
        ].map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 rounded-lg px-3 py-1 text-[11px] font-semibold ${
                isActive
                  ? item.isAi
                    ? 'text-[#6C55C7]'
                    : 'text-[#F05A28]'
                  : 'text-[#70757D]'
              }`
            }
          >
            <item.icon className="h-5 w-5" />
            {item.label}
          </NavLink>
        ))}
      </nav>

      {/* Slide-over Shared Cart Drawer */}
      {cartDrawerOpen && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <div
            className="absolute inset-0 bg-black/35 backdrop-blur-[1px]"
            onClick={() => setCartDrawerOpen(false)}
          />
          <aside
            className="relative z-10 flex h-full w-full max-w-sm flex-col bg-white p-5 shadow-2xl"
            aria-label="Shopping cart"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#202124]">Your Cart</h2>
              <button
                type="button"
                onClick={() => setCartDrawerOpen(false)}
                className="rounded-lg p-1.5 text-[#70757D] hover:bg-[#FAF4F0]"
                aria-label="Close cart"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <CartPanel onPreviewOrder={handleOpenPreview} previewLoading={previewLoading} />
            </div>
          </aside>
        </div>
      )}

      {/* Order Preview & Confirmation Modal */}
      {preview && (
        <OrderPreviewModal
          preview={preview}
          onClose={() => setPreview(null)}
          onConfirm={(hv) => void handleConfirmOrder(hv)}
          placing={placingOrder}
        />
      )}

      {/* Different Restaurant Replacement Modal */}
      {replacePrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#F0E7E1] bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-[#202124]">Replace cart items?</h3>
            <p className="mt-2 text-sm text-[#70757D]">
              Your cart already has items from <strong>{replacePrompt.currentRestaurant}</strong>. Orders support one restaurant at a time. Clear your cart and add this new dish?
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={cancelReplaceRestaurant}
                className="flex-1 rounded-xl border border-[#F0E7E1] py-2 text-sm font-semibold text-[#202124]"
              >
                Keep current
              </button>
              <button
                type="button"
                onClick={() => void confirmReplaceRestaurant()}
                className="flex-1 rounded-xl bg-[#F05A28] py-2 text-sm font-semibold text-white hover:bg-[#C9431B]"
              >
                Replace cart
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Stack */}
      <div className="pointer-events-none fixed bottom-20 right-4 z-50 flex flex-col gap-2 md:bottom-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex max-w-xs items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg ${
              t.tone === 'success'
                ? 'border-[#218653]/25 bg-[#F2FBF6] text-[#196B42]'
                : t.tone === 'error'
                  ? 'border-[#C93636]/25 bg-[#FEF1F1] text-[#A92626]'
                  : 'border-[#F0E7E1] bg-white text-[#202124]'
            }`}
          >
            {t.tone === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : t.tone === 'error' ? (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#6C55C7]" />
            )}
            <span className="flex-1">{t.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="opacity-60 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
