import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { getNextSimulatedStatus } from '../policies/sanitization-and-lifecycle.js';
import type { OrderStatus } from '../types.js';
import { transitionOrderStatus } from './order-service.js';

let simulatorTimer: NodeJS.Timeout | null = null;

const STATUS_NOTES: Record<string, string> = {
  ACCEPTED: 'Simulated restaurant confirmed your order',
  PREPARING: 'Simulated kitchen started preparing your items',
  OUT_FOR_DELIVERY: 'Simulated delivery partner picked up your order',
  DELIVERED: 'Simulated order marked as delivered',
};

export function runSimulatorTick(db: DatabaseSync): number {
  const activeOrders = db
    .prepare(`
      SELECT id, status, updated_at
      FROM orders
      WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
    `)
    .all() as Array<{ id: string; status: OrderStatus; updated_at: string }>;

  let advanced = 0;
  const nowMs = Date.now();
  const minDwellMs = Math.max(4000, config.simulatorTickMs - 1000);

  for (const ord of activeOrders) {
    const elapsed = nowMs - new Date(ord.updated_at).getTime();
    if (elapsed < minDwellMs) continue;

    const next = getNextSimulatedStatus(ord.status);
    if (!next) continue;

    const ok = transitionOrderStatus(db, ord.id, next, 'order_simulator', STATUS_NOTES[next]);
    if (ok) advanced++;
  }

  return advanced;
}

export function startOrderSimulator(db: DatabaseSync): void {
  if (!config.simulatorEnabled || simulatorTimer) return;
  simulatorTimer = setInterval(() => {
    try {
      runSimulatorTick(db);
    } catch (err) {
      console.error('[simulator] tick error:', err);
    }
  }, config.simulatorTickMs);
  simulatorTimer.unref?.();
}

export function stopOrderSimulator(): void {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}
