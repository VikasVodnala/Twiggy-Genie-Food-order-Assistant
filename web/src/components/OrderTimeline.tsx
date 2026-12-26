import { Check, XCircle } from 'lucide-react';
import { formatTime, type OrderStatus } from '../lib/types';

const STEPS: Array<{ status: OrderStatus; label: string }> = [
  { status: 'PLACED', label: 'Placed' },
  { status: 'ACCEPTED', label: 'Accepted' },
  { status: 'PREPARING', label: 'Preparing' },
  { status: 'OUT_FOR_DELIVERY', label: 'Out for delivery' },
  { status: 'DELIVERED', label: 'Delivered' },
];

export function OrderTimeline({
  status,
  history,
}: {
  status: OrderStatus;
  history: Array<{ new_status: OrderStatus; created_at: string }>;
}) {
  if (status === 'CANCELLED') {
    const cancelEvt = history.find((h) => h.new_status === 'CANCELLED');
    return (
      <div className="flex items-center gap-2 rounded-xl border border-[#C93636]/25 bg-[#FEF1F1] px-4 py-3 text-sm font-medium text-[#A92626]">
        <XCircle className="h-5 w-5 shrink-0" />
        <span>
          Order cancelled{cancelEvt ? ` at ${formatTime(cancelEvt.created_at)}` : ''}.
        </span>
      </div>
    );
  }

  const currentIdx = STEPS.findIndex((s) => s.status === status);
  const timeMap = new Map<OrderStatus, string>();
  for (const h of history) timeMap.set(h.new_status, formatTime(h.created_at));

  return (
    <div>
      {/* Desktop horizontal stepper */}
      <div className="hidden items-start sm:flex">
        {STEPS.map((step, idx) => {
          const done = idx < currentIdx || status === 'DELIVERED';
          const active = idx === currentIdx && status !== 'DELIVERED';
          const ts = timeMap.get(step.status);
          return (
            <div key={step.status} className="relative flex flex-1 flex-col items-center text-center">
              {idx > 0 && (
                <div
                  className={`absolute left-0 right-1/2 top-3.5 h-0.5 ${
                    idx <= currentIdx ? 'bg-[#218653]' : 'bg-[#E9DFD8]'
                  }`}
                />
              )}
              {idx < STEPS.length - 1 && (
                <div
                  className={`absolute left-1/2 right-0 top-3.5 h-0.5 ${
                    idx < currentIdx ? 'bg-[#218653]' : 'bg-[#E9DFD8]'
                  }`}
                />
              )}
              <div
                className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 text-xs font-bold ${
                  done
                    ? 'border-[#218653] bg-[#218653] text-white'
                    : active
                      ? 'border-[#F05A28] bg-[#FFF0E9] text-[#F05A28] ring-4 ring-[#F05A28]/15'
                      : 'border-[#E5DAD2] bg-white text-[#9CA3AF]'
                }`}
              >
                {done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
              </div>
              <span
                className={`mt-2 text-xs font-semibold ${
                  done || active ? 'text-[#202124]' : 'text-[#9CA3AF]'
                }`}
              >
                {step.label}
              </span>
              {ts && <span className="mt-0.5 text-[11px] text-[#70757D] tabular-nums">{ts}</span>}
            </div>
          );
        })}
      </div>

      {/* Mobile vertical stepper */}
      <div className="space-y-3 sm:hidden">
        {STEPS.map((step, idx) => {
          const done = idx < currentIdx || status === 'DELIVERED';
          const active = idx === currentIdx && status !== 'DELIVERED';
          const ts = timeMap.get(step.status);
          return (
            <div key={step.status} className="flex items-center gap-3">
              <div
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold ${
                  done
                    ? 'border-[#218653] bg-[#218653] text-white'
                    : active
                      ? 'border-[#F05A28] bg-[#FFF0E9] text-[#F05A28]'
                      : 'border-[#E5DAD2] bg-white text-[#9CA3AF]'
                }`}
              >
                {done ? <Check className="h-3 w-3" /> : idx + 1}
              </div>
              <div className="flex flex-1 items-center justify-between">
                <span className={`text-xs font-semibold ${done || active ? 'text-[#202124]' : 'text-[#9CA3AF]'}`}>
                  {step.label}
                </span>
                {ts && <span className="text-[11px] text-[#70757D] tabular-nums">{ts}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
