import { Clock, MapPin, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { OrderTimeline } from '../components/OrderTimeline';
import { useApp } from '../context/AppContext';
import { api, getStoredToken } from '../lib/api';
import { formatRupees, formatTime, type OrderView } from '../lib/types';

export function OrdersPage() {
  const { auth, toast, refreshActiveOrder } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const selectedId = searchParams.get('selected') ?? orders[0]?.id;
  const selectedOrder = orders.find((o) => o.id === selectedId) ?? orders[0] ?? null;

  const loadOrders = async () => {
    if (!auth) {
      setLoading(false);
      return;
    }
    try {
      const { orders: list } = await api.listOrders();
      setOrders(list);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load orders', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrders();
  }, [auth?.user.id]);

  // Real-time SSE updates for active selected order
  useEffect(() => {
    if (!selectedOrder || ['DELIVERED', 'CANCELLED'].includes(selectedOrder.status)) return;
    const token = getStoredToken();
    if (!token) return;

    const es = new EventSource(
      `/api/orders/${encodeURIComponent(selectedOrder.id)}/events?token=${encodeURIComponent(token)}`
    );

    es.onmessage = (evt) => {
      try {
        const updated = JSON.parse(evt.data) as OrderView;
        setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
        void refreshActiveOrder();
      } catch {
        // ignore parse errors
      }
    };

    return () => es.close();
  }, [selectedOrder?.id, selectedOrder?.status]);

  const handleCancel = async (orderId: string) => {
    setCancellingId(orderId);
    try {
      const updated = await api.cancelOrder(orderId, 'Cancelled from Orders page');
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      await refreshActiveOrder();
      toast('Order cancelled.', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cancellation not allowed.', 'error');
    } finally {
      setCancellingId(null);
    }
  };

  if (!auth) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-2xl font-bold text-[#202124]">Your Orders</h1>
        <p className="mt-2 text-sm text-[#70757D]">Sign in to track live simulated deliveries and view order history.</p>
        <Link
          to="/login"
          className="mt-5 inline-block rounded-xl bg-[#F05A28] px-5 py-2.5 text-sm font-semibold text-white"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-[#202124]">Orders</h1>
          <p className="text-xs text-[#70757D]">
            Live order updates stream via SSE from our backend order lifecycle simulator.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOrders()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#F0E7E1] bg-white px-3 py-2 text-xs font-semibold text-[#202124] hover:bg-[#FFF9F5]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="h-64 rounded-2xl skeleton" />
      ) : orders.length === 0 ? (
        <div className="rounded-3xl border border-[#F0E7E1] bg-white p-12 text-center">
          <Sparkles className="mx-auto h-10 w-10 text-[#6C55C7]" />
          <h2 className="mt-3 text-lg font-bold text-[#202124]">No orders yet</h2>
          <p className="mt-1 text-sm text-[#70757D]">
            Place your first verified order through browsing or Genie AI.
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <Link
              to="/restaurants"
              className="rounded-xl border border-[#F0E7E1] px-4 py-2 text-sm font-semibold text-[#202124]"
            >
              Browse restaurants
            </Link>
            <Link
              to="/genie"
              className="rounded-xl bg-[#6C55C7] px-4 py-2 text-sm font-semibold text-white"
            >
              Ask Genie
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Order List */}
          <div className="space-y-2.5 lg:col-span-4">
            {orders.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => setSearchParams({ selected: o.id })}
                className={`w-full rounded-2xl border p-3.5 text-left transition ${
                  selectedOrder?.id === o.id
                    ? 'border-[#F05A28] bg-white shadow-sm'
                    : 'border-[#F0E7E1] bg-white/80 hover:border-[#F05A28]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-bold text-[#202124]">{o.restaurant_name}</span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      o.status === 'DELIVERED'
                        ? 'bg-[#EBF7F0] text-[#196B42]'
                        : o.status === 'CANCELLED'
                          ? 'bg-[#FEF1F1] text-[#A92626]'
                          : 'bg-[#FFF0E9] text-[#C9431B]'
                    }`}
                  >
                    {o.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#70757D] tabular-nums">
                  {o.id} · {formatRupees(o.total_paise)}
                </p>
                <p className="mt-0.5 text-[11px] text-[#9CA3AF] tabular-nums">
                  Placed {formatTime(o.created_at)} · {o.items.reduce((s, i) => s + i.quantity, 0)} item(s)
                </p>
              </button>
            ))}
          </div>

          {/* Selected Order Detail */}
          {selectedOrder && (
            <div className="rounded-3xl border border-[#F0E7E1] bg-white p-6 shadow-sm lg:col-span-8">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F0E7E1] pb-4">
                <div className="flex items-center gap-3">
                  <img
                    src={selectedOrder.restaurant_image_url}
                    alt={selectedOrder.restaurant_name}
                    className="h-14 w-14 rounded-2xl object-cover"
                  />
                  <div>
                    <h2 className="text-xl font-bold text-[#202124]">{selectedOrder.restaurant_name}</h2>
                    <p className="text-xs font-mono text-[#70757D] tabular-nums">Order ID: {selectedOrder.id}</p>
                    <span className="mt-1 inline-block rounded bg-[#F3F0FC] px-2 py-0.5 text-[10px] font-semibold text-[#6C55C7]">
                      SIMULATED LIFECYCLE
                    </span>
                  </div>
                </div>

                {selectedOrder.can_cancel && (
                  <button
                    type="button"
                    disabled={cancellingId === selectedOrder.id}
                    onClick={() => void handleCancel(selectedOrder.id)}
                    className="rounded-xl border border-[#C93636]/30 bg-[#FEF1F1] px-3.5 py-2 text-xs font-semibold text-[#A92626] hover:bg-[#FDE2E2]"
                  >
                    {cancellingId === selectedOrder.id ? 'Cancelling…' : 'Cancel order'}
                  </button>
                )}
              </div>

              <div className="py-6">
                <OrderTimeline status={selectedOrder.status} history={selectedOrder.history} />
              </div>

              <div className="grid gap-4 border-t border-[#F0E7E1] pt-4 sm:grid-cols-2">
                <div className="rounded-xl bg-[#FFF9F5] p-3 text-xs">
                  <p className="flex items-center gap-1 font-bold text-[#202124]">
                    <MapPin className="h-3.5 w-3.5 text-[#F05A28]" /> Delivery address
                  </p>
                  <p className="mt-1 text-[#555B64]">
                    {selectedOrder.address.label}: {selectedOrder.address.line1}, {selectedOrder.address.area}, {selectedOrder.address.city}
                  </p>
                </div>
                <div className="rounded-xl bg-[#FFF9F5] p-3 text-xs">
                  <p className="flex items-center gap-1 font-bold text-[#202124]">
                    <Clock className="h-3.5 w-3.5 text-[#F05A28]" /> ETA basis
                  </p>
                  <p className="mt-1 text-[#555B64] tabular-nums">
                    {selectedOrder.eta_min_minutes}–{selectedOrder.eta_max_minutes} mins · {selectedOrder.eta_basis}
                  </p>
                </div>
              </div>

              <div className="mt-5">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#70757D]">Items</h3>
                <div className="mt-2 space-y-1.5 text-sm">
                  {selectedOrder.items.map((item) => (
                    <div key={item.dish_id} className="flex justify-between rounded-xl border border-[#F0E7E1] px-3 py-2">
                      <span>
                        <strong className="tabular-nums">{item.quantity}×</strong> {item.dish_name}
                      </span>
                      <span className="font-semibold tabular-nums">{formatRupees(item.line_total_paise)}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-4 space-y-1 text-xs">
                  <div className="flex justify-between text-[#70757D]">
                    <span>Subtotal</span>
                    <span className="tabular-nums">{formatRupees(selectedOrder.subtotal_paise)}</span>
                  </div>
                  <div className="flex justify-between text-[#70757D]">
                    <span>Delivery fee</span>
                    <span className="tabular-nums">{formatRupees(selectedOrder.delivery_fee_paise)}</span>
                  </div>
                  <div className="flex justify-between text-[#70757D]">
                    <span>Platform fee</span>
                    <span className="tabular-nums">{formatRupees(selectedOrder.platform_fee_paise)}</span>
                  </div>
                  <div className="flex justify-between text-[#70757D]">
                    <span>Tax (5% GST)</span>
                    <span className="tabular-nums">{formatRupees(selectedOrder.tax_paise)}</span>
                  </div>
                  <div className="flex justify-between border-t border-dashed border-[#E6DCD5] pt-2 text-base font-bold text-[#202124]">
                    <span>Total paid</span>
                    <span className="tabular-nums">{formatRupees(selectedOrder.total_paise)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
