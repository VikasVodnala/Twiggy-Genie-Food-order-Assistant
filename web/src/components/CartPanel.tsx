import { AlertTriangle, Check, Clock, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { formatRupees } from '../lib/types';
import { DietaryBadge } from './DietaryBadge';

export function CartPanel({
  onPreviewOrder,
  previewLoading = false,
  compact = false,
}: {
  onPreviewOrder: () => void;
  previewLoading?: boolean;
  compact?: boolean;
}) {
  const { auth, cart, updateCartQty, removeCartItem, clearCart } = useApp();

  if (!auth) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF0E9] text-[#F05A28]">
          <ShoppingBag className="h-6 w-6" />
        </div>
        <h3 className="text-base font-semibold text-[#202124]">Your shared cart</h3>
        <p className="mt-1 text-sm text-[#70757D]">
          Sign in to sync your cart across browsing and Genie AI.
        </p>
        <Link
          to="/login"
          className="mt-4 inline-flex items-center justify-center rounded-xl bg-[#F05A28] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#C9431B]"
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFF0E9] text-[#F05A28]">
          <ShoppingBag className="h-6 w-6" />
        </div>
        <h3 className="text-base font-semibold text-[#202124]">Find something delicious</h3>
        <p className="mt-1 max-w-[240px] text-sm text-[#70757D]">
          Add dishes from any open restaurant or ask Genie to build a safe cart for you.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Link
            to="/restaurants"
            className="rounded-xl border border-[#F0E7E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#202124] hover:border-[#F05A28]/40"
          >
            Browse restaurants
          </Link>
          <Link
            to="/genie"
            className="rounded-xl bg-[#6C55C7] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#5B45B3]"
          >
            Ask Genie
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Restaurant header */}
      <div className="flex items-start justify-between gap-2 border-b border-[#F0E7E1] pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-bold text-[#202124]">{cart.restaurant.name}</h3>
            {!cart.restaurant.is_open && (
              <span className="shrink-0 rounded bg-[#FDECEC] px-1.5 py-0.5 text-[10px] font-semibold text-[#C93636]">
                CLOSED
              </span>
            )}
          </div>
          {cart.eta && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-[#70757D] tabular-nums">
              <Clock className="h-3 w-3" />
              Est. {cart.eta.eta_min_minutes}–{cart.eta.eta_max_minutes} mins · {cart.eta.distance_km.toFixed(1)} km
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void clearCart()}
          className="rounded-lg p-1.5 text-[#70757D] hover:bg-[#FEF1F1] hover:text-[#C93636]"
          aria-label="Clear cart"
          title="Clear cart"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {/* Violations banner */}
      {cart.violations.length > 0 && (
        <div className="mt-3 rounded-xl border border-[#C93636]/25 bg-[#FEF1F1] p-2.5 text-xs text-[#A92626]">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Action needed before checkout
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {cart.violations.slice(0, 3).map((v, i) => (
              <li key={i}>{v.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Items */}
      <div className={`nice-scroll flex-1 space-y-2.5 overflow-y-auto py-3 ${compact ? 'max-h-[260px]' : ''}`}>
        {cart.items.map((item) => (
          <div
            key={item.id}
            className={`rounded-xl border p-2.5 ${
              item.policy_issues.length > 0
                ? 'border-[#C93636]/35 bg-[#FEF6F6]'
                : 'border-[#F0E7E1] bg-[#FFFDFB]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <img
                src={item.image_url}
                alt={item.dish_name}
                className="h-11 w-11 shrink-0 rounded-lg object-cover"
              />
              <div className="min-w-0 flex-1">
                <DietaryBadge
                  isVeg={item.is_veg}
                  containsEgg={item.contains_egg}
                  isJainFriendly={item.is_jain_friendly}
                />
                <p className="mt-1 line-clamp-1 text-xs font-semibold text-[#202124]">
                  {item.dish_name}
                </p>
                <div className="mt-1.5 flex items-center justify-between">
                  <span className="text-xs font-bold text-[#202124] tabular-nums">
                    {formatRupees(item.line_total_paise)}
                  </span>
                  <div className="inline-flex items-center rounded-lg border border-[#F0E7E1] bg-white">
                    <button
                      type="button"
                      onClick={() =>
                        item.quantity <= 1
                          ? void removeCartItem(item.id)
                          : void updateCartQty(item.id, item.quantity - 1)
                      }
                      className="flex h-6 w-6 items-center justify-center text-[#70757D] hover:text-[#C93636]"
                      aria-label={`Decrease quantity of ${item.dish_name}`}
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="min-w-[20px] text-center text-xs font-semibold tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => void updateCartQty(item.id, item.quantity + 1)}
                      className="flex h-6 w-6 items-center justify-center text-[#F05A28] hover:text-[#C9431B]"
                      aria-label={`Increase quantity of ${item.dish_name}`}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Totals */}
      <div className="border-t border-[#F0E7E1] pt-3">
        <div className="space-y-1.5 text-xs">
          <div className="flex justify-between text-[#70757D]">
            <span>Item subtotal</span>
            <span className="tabular-nums text-[#202124]">{formatRupees(cart.pricing.subtotal_paise)}</span>
          </div>
          <div className="flex justify-between text-[#70757D]">
            <span>Delivery fee</span>
            <span className="tabular-nums text-[#202124]">{formatRupees(cart.pricing.delivery_fee_paise)}</span>
          </div>
          <div className="flex justify-between text-[#70757D]">
            <span>Platform fee</span>
            <span className="tabular-nums text-[#202124]">{formatRupees(cart.pricing.platform_fee_paise)}</span>
          </div>
          <div className="flex justify-between text-[#70757D]">
            <span>Taxes (5% GST)</span>
            <span className="tabular-nums text-[#202124]">{formatRupees(cart.pricing.tax_paise)}</span>
          </div>
          <div className="flex justify-between border-t border-dashed border-[#E6DCD5] pt-2 text-sm font-bold text-[#202124]">
            <span>Total payable</span>
            <span className="tabular-nums">{formatRupees(cart.pricing.total_paise)}</span>
          </div>
        </div>

        {/* Budget & high-value status */}
        {cart.pricing.budget_paise !== null && (
          <p
            className={`mt-2 flex items-center gap-1 text-[11px] font-medium ${
              cart.pricing.within_budget ? 'text-[#218653]' : 'text-[#B7791F]'
            }`}
          >
            {cart.pricing.within_budget ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Within your {formatRupees(cart.pricing.budget_paise)} budget (incl. fees & GST)
              </>
            ) : (
              <>
                <AlertTriangle className="h-3.5 w-3.5" />
                Exceeds your {formatRupees(cart.pricing.budget_paise)} budget
              </>
            )}
          </p>
        )}

        {cart.pricing.high_value_confirmation_required && (
          <p className="mt-1.5 rounded-lg bg-[#FFF8EB] px-2 py-1 text-[11px] font-medium text-[#925C0D]">
            Orders above ₹2,000 require an extra explicit confirmation step.
          </p>
        )}

        <button
          type="button"
          onClick={onPreviewOrder}
          disabled={!cart.valid_for_checkout || previewLoading}
          className="mt-3 w-full rounded-xl bg-[#F05A28] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#C9431B] disabled:cursor-not-allowed disabled:bg-[#D5CCC6]"
        >
          {previewLoading ? 'Validating order…' : 'Preview order'}
        </button>
        <p className="mt-1.5 text-center text-[10px] text-[#70757D]">
          Cart v{cart.version} · Prices & safety revalidated on server
        </p>
      </div>
    </div>
  );
}
