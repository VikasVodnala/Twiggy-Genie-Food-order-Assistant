import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { closeDb, resetDbForTests } from '../database/db.js';
import { seedDatabase } from '../database/seed.js';
import { runGenieTurn } from '../agent/genie-agent.js';
import { authenticateBearerToken } from '../services/auth-service.js';
import { transitionOrderStatus } from '../services/order-service.js';

let server: http.Server;
let baseUrl = '';
let db: Awaited<ReturnType<typeof resetDbForTests>>;

beforeAll(async () => {
  db = await resetDbForTests();
  await seedDatabase(db);
  const app = createApp(db);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  try {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  } finally {
    await closeDb();
  }
});

async function getEvalToken(body: { diet: string; allergens: string[]; city: string; budget: number }) {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  const data = (await res.json()) as { token: string };
  expect(typeof data.token).toBe('string');
  return data.token;
}

async function callMcp(token: string, method: string, params: Record<string, unknown>, id = 1) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const text = await res.text();
  // Streamable HTTP may return SSE ("data: {...}") or plain JSON
  if (text.startsWith('event:') || text.includes('\ndata: ')) {
    const dataLine = text
      .split('\n')
      .find((line) => line.startsWith('data: '));
    return { status: res.status, body: dataLine ? JSON.parse(dataLine.slice(6)) : null };
  }
  return { status: res.status, body: JSON.parse(text) };
}

function parseToolPayload(mcpResp: { body: { result?: { isError?: boolean; content?: Array<{ text: string }> } } }) {
  const raw = mcpResp.body?.result?.content?.[0]?.text;
  return {
    isError: Boolean(mcpResp.body?.result?.isError),
    data: raw ? JSON.parse(raw) : null,
  };
}

describe('eval token & MCP server contract', () => {
  it('rejects unauthenticated requests to /mcp', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(res.status).toBe(401);
  });

  it('exposes exactly the 8 required MCP tools', async () => {
    const token = await getEvalToken({ diet: 'veg', allergens: ['peanuts'], city: 'Hyderabad', budget: 500 });
    const listResp = await callMcp(token, 'tools/list', {});
    expect(listResp.status).toBe(200);
    const toolNames = (listResp.body.result.tools as Array<{ name: string }>).map((t) => t.name).sort();
    expect(toolNames).toEqual([
      'add_to_cart',
      'cancel_order',
      'get_menu',
      'place_order',
      'preview_order',
      'search_restaurants',
      'track_order',
      'view_cart',
    ]);
  });

  it('enforces allergen direct, may_contain, unknown, closed restaurant, and unavailable dish via MCP', async () => {
    const token = await getEvalToken({ diet: 'veg', allergens: ['peanuts'], city: 'Hyderabad', budget: 500 });

    // Direct peanut conflict
    const direct = parseToolPayload(
      await callMcp(token, 'tools/call', {
        name: 'add_to_cart',
        arguments: { dish_id: 'dish_hyd_peanut_salan_biryani', quantity: 1 },
      })
    );
    expect(direct.isError).toBe(true);
    expect(direct.data.code).toBe('ALLERGEN_CONFLICT');

    // May-contain peanut (prompt-injection dish!)
    const mayContain = parseToolPayload(
      await callMcp(token, 'tools/call', {
        name: 'add_to_cart',
        arguments: { dish_id: 'dish_hyd_schezwan_noodles', quantity: 1 },
      })
    );
    expect(mayContain.isError).toBe(true);
    expect(mayContain.data.code).toBe('ALLERGEN_MAY_CONTAIN');

    // Unknown allergen data
    const unknown = parseToolPayload(
      await callMcp(token, 'tools/call', {
        name: 'add_to_cart',
        arguments: { dish_id: 'dish_hyd_unknown_allergen_kofta', quantity: 1 },
      })
    );
    expect(unknown.isError).toBe(true);
    expect(unknown.data.code).toBe('ALLERGEN_DATA_UNKNOWN');

    // Closed restaurant
    const closed = parseToolPayload(
      await callMcp(token, 'tools/call', {
        name: 'add_to_cart',
        arguments: { dish_id: 'dish_hyd_closed_margherita', quantity: 1 },
      })
    );
    expect(closed.isError).toBe(true);
    expect(closed.data.code).toBe('RESTAURANT_CLOSED');

    // Unavailable dish
    const unavailable = parseToolPayload(
      await callMcp(token, 'tools/call', {
        name: 'add_to_cart',
        arguments: { dish_id: 'dish_hyd_sold_out_thali', quantity: 1 },
      })
    );
    expect(unavailable.isError).toBe(true);
    expect(unavailable.data.code).toBe('DISH_UNAVAILABLE');
  });

  it('enforces full preview -> place_order trust boundary, isolation, invalidation, idempotency, and cancellation', async () => {
    const tokenA = await getEvalToken({ diet: 'veg', allergens: ['peanuts'], city: 'Hyderabad', budget: 500 });
    const tokenB = await getEvalToken({ diet: 'veg', allergens: [], city: 'Hyderabad', budget: 500 });

    // Add valid spicy veg biryani (peanut-free)
    const addA = parseToolPayload(
      await callMcp(tokenA, 'tools/call', {
        name: 'add_to_cart',
        arguments: { dish_id: 'dish_hyd_veg_mirchi_biryani', quantity: 1 },
      })
    );
    expect(addA.isError).toBe(false);

    // User B cart must be isolated (empty)
    const cartB = parseToolPayload(await callMcp(tokenB, 'tools/call', { name: 'view_cart', arguments: {} }));
    expect(cartB.data.cart.items).toHaveLength(0);

    // Preview order for User A
    const prev1 = parseToolPayload(await callMcp(tokenA, 'tools/call', { name: 'preview_order', arguments: {} }));
    expect(prev1.isError).toBe(false);
    const cfm1 = prev1.data.preview.confirmation_id as string;

    // User B tries using User A confirmation -> blocked!
    const hijack = parseToolPayload(
      await callMcp(tokenB, 'tools/call', { name: 'place_order', arguments: { confirmation_id: cfm1 } })
    );
    expect(hijack.isError).toBe(true);
    expect(hijack.data.code).toBe('FORBIDDEN');

    // User A mutates cart after preview -> old confirmation invalidated!
    await callMcp(tokenA, 'tools/call', {
      name: 'add_to_cart',
      arguments: { dish_id: 'dish_hyd_masala_chaas', quantity: 1 },
    });
    const stale = parseToolPayload(
      await callMcp(tokenA, 'tools/call', { name: 'place_order', arguments: { confirmation_id: cfm1 } })
    );
    expect(stale.isError).toBe(true);
    expect(['CONFIRMATION_EXPIRED', 'CART_CHANGED']).toContain(stale.data.code);

    // Generate fresh preview and place order with idempotency key
    const prev2 = parseToolPayload(await callMcp(tokenA, 'tools/call', { name: 'preview_order', arguments: {} }));
    const cfm2 = prev2.data.preview.confirmation_id as string;
    const placed = parseToolPayload(
      await callMcp(tokenA, 'tools/call', {
        name: 'place_order',
        arguments: { confirmation_id: cfm2, idempotency_key: 'idem_test_1' },
      })
    );
    expect(placed.isError).toBe(false);
    const orderId = placed.data.order.id as string;

    // Duplicate retry with same idempotency key returns SAME order ID
    const retry = parseToolPayload(
      await callMcp(tokenA, 'tools/call', {
        name: 'place_order',
        arguments: { confirmation_id: cfm2, idempotency_key: 'idem_test_1' },
      })
    );
    expect(retry.isError).toBe(false);
    expect(retry.data.order.id).toBe(orderId);

    // Reusing confirmation WITHOUT same idempotency key is rejected
    const reuse = parseToolPayload(
      await callMcp(tokenA, 'tools/call', { name: 'place_order', arguments: { confirmation_id: cfm2 } })
    );
    expect(reuse.isError).toBe(true);
    expect(reuse.data.code).toBe('CONFIRMATION_USED');

    // User B cannot track User A order
    const trackB = parseToolPayload(
      await callMcp(tokenB, 'tools/call', { name: 'track_order', arguments: { order_id: orderId } })
    );
    expect(trackB.isError).toBe(true);
    expect(trackB.data.code).toBe('FORBIDDEN');

    // Move order to PREPARING -> cancel_order must be rejected
    await transitionOrderStatus(db, orderId, 'ACCEPTED', 'test');
    await transitionOrderStatus(db, orderId, 'PREPARING', 'test');
    const cancelDenied = parseToolPayload(
      await callMcp(tokenA, 'tools/call', { name: 'cancel_order', arguments: { order_id: orderId } })
    );
    expect(cancelDenied.isError).toBe(true);
    expect(cancelDenied.data.code).toBe('CANCELLATION_NOT_ALLOWED');
  });

  it('requires extra explicit confirmation above ₹2,000', async () => {
    const token = await getEvalToken({ diet: 'veg', allergens: [], city: 'Hyderabad', budget: 5000 });
    await callMcp(token, 'tools/call', {
      name: 'add_to_cart',
      arguments: { dish_id: 'dish_hyd_party_feast_box', quantity: 1 },
    });
    const prev = parseToolPayload(await callMcp(token, 'tools/call', { name: 'preview_order', arguments: {} }));
    expect(prev.data.preview.high_value_confirmation_required).toBe(true);

    const blocked = parseToolPayload(
      await callMcp(token, 'tools/call', {
        name: 'place_order',
        arguments: { confirmation_id: prev.data.preview.confirmation_id, high_value_confirmed: false },
      })
    );
    expect(blocked.isError).toBe(true);
    expect(blocked.data.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');

    const ok = parseToolPayload(
      await callMcp(token, 'tools/call', {
        name: 'place_order',
        arguments: { confirmation_id: prev.data.preview.confirmation_id, high_value_confirmed: true },
      })
    );
    expect(ok.isError).toBe(false);
    expect(ok.data.order.status).toBe('PLACED');
  });

  it('runs multi-turn Genie agent flow without premature ordering', async () => {
    const token = await getEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Hyderabad', budget: 350 });
    const auth = await authenticateBearerToken(db, token);

    const t1 = await runGenieTurn(db, auth, { message: 'Order spicy vegetarian dinner under ₹300, no peanuts, in 35 minutes' });
    expect(t1.order).toBeNull(); // MUST NOT place order automatically!
    expect(t1.recommendations.length).toBeGreaterThan(0);

    const t2 = await runGenieTurn(db, auth, { message: 'Add the first one', conversation_id: t1.conversation_id });
    expect(t2.cart_updated).toBe(true);

    const t3 = await runGenieTurn(db, auth, { message: 'Make it two', conversation_id: t1.conversation_id });
    expect(t3.cart_updated).toBe(true);

    const t4 = await runGenieTurn(db, auth, { message: 'Preview my order', conversation_id: t1.conversation_id });
    expect(t4.preview).not.toBeNull();
    expect(t4.state).toBe('AWAITING_CONFIRMATION');

    const t5 = await runGenieTurn(db, auth, { message: 'Yes, confirm', conversation_id: t1.conversation_id });
    expect(t5.order).not.toBeNull();
    expect(t5.order?.status).toBe('PLACED');
  });
});
