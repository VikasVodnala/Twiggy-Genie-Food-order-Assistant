
import type { Pool } from 'pg';
import { config } from '../config.js';
import { getNextSimulatedStatus } from '../policies/sanitization-and-lifecycle.js';
import type { OrderStatus } from '../types.js';
import { transitionOrderStatus } from './order-service.js';

let simulatorTimer: NodeJS.Timeout | null = null;
let tickRunning = false;

const STATUS_NOTES: Record<string, string> = {
  ACCEPTED: 'Simulated restaurant confirmed your order',
  PREPARING: 'Simulated kitchen started preparing your items',
  OUT_FOR_DELIVERY: 'Simulated delivery partner picked up your order',
  DELIVERED: 'Simulated order marked as delivered',
};

export async function runSimulatorTick(db: Pool): Promise<number> {
  if (tickRunning) return 0;

  tickRunning = true;

  try {
    const result = await db.query<{
      id: string;
      status: OrderStatus;
      updated_at: string | Date;
    }>(`
      SELECT id, status, updated_at
      FROM orders
      WHERE status IN (
        'PLACED',
        'ACCEPTED',
        'PREPARING',
        'OUT_FOR_DELIVERY'
      )
      ORDER BY updated_at ASC
    `);

    let advanced = 0;
    const nowMs = Date.now();
    const minDwellMs = Math.max(4000, config.simulatorTickMs - 1000);

    for (const order of result.rows) {
      const elapsed =
        nowMs - new Date(order.updated_at).getTime();

      if (elapsed < minDwellMs) continue;

      const next = getNextSimulatedStatus(order.status);
      if (!next) continue;

      const ok = await transitionOrderStatus(
        db,
        order.id,
        next,
        'order_simulator',
        STATUS_NOTES[next]
      );

      if (ok) advanced++;
    }

    return advanced;
  } finally {
    tickRunning = false;
  }
}

export function startOrderSimulator(db: Pool): void {
  if (!config.simulatorEnabled || simulatorTimer) return;

  simulatorTimer = setInterval(() => {
    void runSimulatorTick(db).catch((error: unknown) => {
      console.error('[simulator] tick error:', error);
    });
  }, config.simulatorTickMs);

  simulatorTimer.unref?.();
}

export function stopOrderSimulator(): void {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}
