import { AlertTriangle, CheckCircle2, Clock, MapPin, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import { formatRupees, formatTime, type OrderPreview } from '../lib/types';

export function OrderPreviewModal({
  preview,
  onClose,
  onConfirm,
  placing,
}: {
  preview: OrderPreview;
  onClose: () => void;
  onConfirm: (highValueConfirmed: boolean) => void;
  placing: boolean;
}) {
  const [highValueAck, setHighValueAck] = useState(false);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
    >
      <div className="nice-scroll max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#F0E7E1] bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#F0E7E1] pb-3">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#EBF7F0] px-2 py-0.5 text-[11px] font-semibold text-[#196B42]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Server-Verified Preview
            </span>
            <h2 id="preview-modal-title" className="mt-1.5 text-lg font-bold text-[#202124]">
              Review & Confirm Order
            </h2>
            <p className="text-xs text-[#70757D]">
              Confirmation ID <span className="font-mono tabular-nums">{preview.confirmation_id.slice(0, 14)}…</span> · Expires at {formatTime(preview.expires_at)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#70757D] hover:bg-[#F7F1ED]"
            aria-label="Close order preview"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Restaurant & Delivery */}
        <div className="mt-4 flex items-center gap-3 rounded-xl bg-[#FFF9F5] p-3">
          <img
            src={preview.restaurant.image_url}
            alt={preview.restaurant.name}
            className="h-12 w-12 rounded-xl object-cover"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-[#202124]">{preview.restaurant.name}</p>
            <p className="mt-0.5 flex items-center gap-1 text-xs text-[#70757D]">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#F05A28]" />
              <span className="truncate">
                {preview.address.label}: {preview.address.line1}, {preview.address.area}
              </span>
            </p>
            <p className="mt-0.5 flex items-center gap-1 text-xs text-[#70757D] tabular-nums">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              ETA {preview.eta.eta_min_minutes}–{preview.eta.eta_max_minutes} mins ({preview.eta.basis})
            </p>
          </div>
        </div>

        {/* Items */}
        <div className="mt-4 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#70757D]">Items ({preview.items.length})</h3>
          {preview.items.map((item) => (
            <div key={item.id} className="flex items-center justify-between rounded-xl border border-[#F0E7E1] px-3 py-2 text-sm">
              <span className="text-[#202124]">
                <strong className="tabular-nums">{item.quantity}×</strong> {item.dish_name}
              </span>
              <span className="font-semibold tabular-nums text-[#202124]">
                {formatRupees(item.line_total_paise)}
              </span>
            </div>
          ))}
        </div>

        {/* Pricing */}
        <div className="mt-4 space-y-1.5 rounded-xl border border-[#F0E7E1] bg-[#FFFDFB] p-3 text-xs">
          <div className="flex justify-between text-[#70757D]">
            <span>Item subtotal</span>
            <span className="tabular-nums text-[#202124]">{formatRupees(preview.pricing.subtotal_paise)}</span>
          </div>
          <div className="flex justify-between text-[#70757D]">
            <span>Delivery fee</span>
            <span className="tabular-nums text-[#202124]">{formatRupees(preview.pricing.delivery_fee_paise)}</span>
          </div>
          <div className="flex justify-between text-[#70757D]">
            <span>Platform fee</span>
            <span className="tabular-nums text-[#202124]">{formatRupees(preview.pricing.platform_fee_paise)}</span>
          </div>
          <div className="flex justify-between text-[#70757D]">
            <span>Taxes (5% GST)</span>
            <span className="tabular-nums text-[#202124]">{formatRupees(preview.pricing.tax_paise)}</span>
          </div>
          <div className="flex justify-between border-t border-dashed border-[#E6DCD5] pt-2 text-base font-bold text-[#202124]">
            <span>Total payable</span>
            <span className="tabular-nums">{formatRupees(preview.pricing.total_paise)}</span>
          </div>
        </div>

        {/* Safety checks */}
        <div className="mt-4 rounded-xl border border-[#218653]/25 bg-[#F2FBF6] p-3 text-xs text-[#196B42]">
          <div className="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="h-4 w-4" />
            Diet & Allergen Check Passed
          </div>
          <ul className="mt-1 space-y-0.5 pl-5 list-disc">
            {preview.diet_allergen_check.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>

        {/* High-value extra confirmation (> ₹2,000) */}
        {preview.high_value_confirmation_required && (
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#B7791F]/40 bg-[#FFF8EB] p-3 text-xs text-[#925C0D]">
            <input
              type="checkbox"
              checked={highValueAck}
              onChange={(e) => setHighValueAck(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#B7791F] accent-[#F05A28]"
            />
            <span>
              <span className="flex items-center gap-1 font-bold">
                <AlertTriangle className="h-3.5 w-3.5" />
                High-value order confirmation (over ₹2,000)
              </span>
              I explicitly confirm placing this order for{' '}
              <strong className="tabular-nums">{formatRupees(preview.pricing.total_paise)}</strong>.
            </span>
          </label>
        )}

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-[#F0E7E1] px-4 py-2.5 text-sm font-semibold text-[#202124] hover:bg-[#FFF9F5]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(preview.high_value_confirmation_required ? highValueAck : true)}
            disabled={placing || (preview.high_value_confirmation_required && !highValueAck)}
            className="flex-[2] rounded-xl bg-[#F05A28] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#C9431B] disabled:cursor-not-allowed disabled:bg-[#D5CCC6]"
          >
            {placing ? 'Placing order…' : `Confirm and place order · ${formatRupees(preview.pricing.total_paise)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
