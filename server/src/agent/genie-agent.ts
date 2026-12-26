import type { DatabaseSync } from 'node:sqlite';
import { SUPPORTED_CITIES } from '../config.js';
import { normalizeAllergen, normalizeAllergenList } from '../policies/diet-allergen-policy.js';
import { HIGH_VALUE_THRESHOLD_PAISE } from '../policies/budget-eta-policy.js';
import type {
  AuthContext,
  DietType,
  GenieState,
  GenieStructuredIntent,
  OrderPreview,
  OrderView,
  SpiceLevel,
  ToolTraceEntry,
} from '../types.js';
import { formatRupees, randomId } from '../utils/crypto.js';
import { DomainError } from '../utils/errors.js';
import {
  addToCart,
  clearCart,
  removeCartItem,
  updateCartItemQuantity,
  viewCart,
} from '../services/cart-service.js';
import {
  getRestaurantMenu,
  searchDishes,
  searchRestaurants,
  type DishSearchResult,
} from '../services/catalogue-service.js';
import { cancelOrder, listUserOrders, placeOrder, previewOrder } from '../services/order-service.js';

export interface GenieTurnResult {
  conversation_id: string;
  state: GenieState;
  reply: string;
  tool_trace: ToolTraceEntry[];
  recommendations: DishSearchResult[];
  preview: OrderPreview | null;
  order: OrderView | null;
  clarification: { question: string; options: string[] } | null;
  cart_updated: boolean;
  extracted_intent: GenieStructuredIntent | null;
  high_value_prompt: boolean;
}

interface StoredConversation {
  id: string;
  user_id: string;
  title: string;
  state: GenieState;
  context_json: string;
  pending_confirmation_id: string | null;
  pending_high_value_ack: number;
  created_at: string;
  updated_at: string;
}

interface ConversationContext {
  last_intent?: GenieStructuredIntent;
  last_recommendations?: Array<{ id: string; name: string; restaurant_id: string; price_paise: number }>;
  pending_confirmation_id?: string | null;
  pending_high_value?: boolean;
  high_value_step_acked?: boolean;
  last_order_id?: string | null;
}

const KNOWN_CUISINES = [
  'biryani',
  'south indian',
  'north indian',
  'pizza',
  'chinese',
  'healthy',
  'snacks',
  'desserts',
  'beverages',
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  do: 2,
  ek: 1,
  teen: 3,
};

/**
 * Deterministic + Hinglish-aware structured intent extractor.
 * Never fabricates prices, allergies, or safety overrides.
 */
export function extractIntent(
  message: string,
  profile: AuthContext['profile'],
  prev?: GenieStructuredIntent
): GenieStructuredIntent {
  const lower = message.toLowerCase();

  // Diet extraction (profile diet remains hard floor inside backend services)
  let diet: DietType | undefined = prev?.diet;
  if (/\bjain\b/.test(lower)) diet = 'jain';
  else if (/\beggetarian\b|\begg\s+only\b|\bwith\s+egg\b/.test(lower)) diet = 'eggetarian';
  else if (/\bnon[-\s]?veg\b|\bchicken\b|\bmutton\b|\bfish\b/.test(lower)) diet = 'nonveg';
  else if (/\bveg\b|\bvegetarian\b|\bpure\s*veg\b/.test(lower)) diet = 'veg';

  // Spice level (English + Hinglish: teekha, mirchi)
  let spice: SpiceLevel | undefined = prev?.spice_level;
  if (/\bspicy\b|\bhot\b|\bfiery\b|\bteekha\b|\btikha\b|\bmirchi\b|\bschezwan\b|\bperi[-\s]?peri\b/.test(lower)) {
    spice = 'hot';
  } else if (/\bless\s+spicy\b|\bmild\b|\bnot\s+spicy\b|\blight\s+spice\b|\bsweet\b|\bkam\s+teekha\b/.test(lower)) {
    spice = 'mild';
  } else if (/\bmedium\s+spice\b|\bmoderate\b/.test(lower)) {
    spice = 'medium';
  }

  // Budget extraction (English + Hinglish: "under ₹300", "below 250", "300 ke andar", "within 400")
  let maxTotalPaise = prev?.max_total_paise;
  const budgetMatch =
    lower.match(/(?:under|below|within|max|budget|upto|up\s+to|less\s+than|keep\s+it\s+under|<=?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/i) ??
    lower.match(/(?:₹|rs\.?|inr)\s*(\d{2,5})\s*(?:max|budget|ke\s+andar|only|or\s+less)?/i) ??
    lower.match(/(\d{2,5})\s*(?:rupees|rs|inr)?\s*ke\s+andar/i);
  if (budgetMatch) {
    maxTotalPaise = Number(budgetMatch[1]) * 100;
  }

  // ETA extraction ("in 30 minutes", "under 25 min", "30 mins")
  let maxEta = prev?.max_eta_minutes;
  const etaMatch = lower.match(/(?:in|under|within|max|less\s+than)?\s*(\d{1,3})\s*(?:min|mins|minutes|m)\b/i);
  if (etaMatch) {
    const val = Number(etaMatch[1]);
    if (val >= 10 && val <= 120) maxEta = val;
  }

  // Allergen exclusions ("no peanuts", "without dairy", "allergic to soy", "bina peanut")
  const extraAllergens = new Set<string>(prev?.exclude_allergens ?? []);
  const allergenKeywords = ['peanut', 'peanuts', 'groundnut', 'dairy', 'milk', 'lactose', 'tree nut', 'cashew', 'almond', 'soy', 'soya', 'wheat', 'gluten', 'egg', 'sesame', 'shellfish', 'fish', 'mustard'];
  for (const kw of allergenKeywords) {
    const negPattern = new RegExp(`(?:no|without|exclude|avoid|free\\s+of|allergic\\s+to|bina)\\s+${kw}\\b`, 'i');
    if (negPattern.test(lower)) {
      extraAllergens.add(normalizeAllergen(kw));
    }
  }

  // City extraction (if explicitly mentioned)
  let city = prev?.city ?? profile.city;
  for (const c of SUPPORTED_CITIES) {
    if (lower.includes(c.toLowerCase())) {
      city = c;
      break;
    }
  }

  // Cuisine extraction
  let cuisine: string | undefined;
  for (const c of KNOWN_CUISINES) {
    if (lower.includes(c)) {
      cuisine = c;
      break;
    }
  }

  // Quantity extraction
  let quantity = 1;
  const qtyNum = lower.match(/\b(?:make\s+it|x|qty|quantity|add|order)\s*(\d{1,2})\b/i);
  if (qtyNum) {
    quantity = Math.max(1, Math.min(20, Number(qtyNum[1])));
  } else {
    for (const [word, num] of Object.entries(NUMBER_WORDS)) {
      if (new RegExp(`\\b(?:make\\s+it|for|add)\\s+${word}\\b`, 'i').test(lower)) {
        quantity = num;
        break;
      }
    }
  }

  // Specific query dish keywords
  const queryTerms: string[] = [];
  const dishKeywords = ['biryani', 'dosa', 'idli', 'paneer', 'chana', 'khichdi', 'dal', 'pizza', 'noodles', 'brownie', 'gulab jamun', 'jamun', 'chaas', 'coffee', 'nimbu', 'drink', 'beverage', 'dessert', 'sweet', 'misal', 'pav bhaji', 'thali', 'bowl', 'roll', 'chicken', 'egg', 'kofta', 'kung pao', 'salan', 'feast'];
  for (const kw of dishKeywords) {
    if (lower.includes(kw)) queryTerms.push(kw);
  }

  return {
    query: queryTerms.length > 0 ? queryTerms.join(' ') : undefined,
    city,
    cuisine,
    diet,
    exclude_allergens: normalizeAllergenList([...profile.allergens, ...Array.from(extraAllergens)]),
    spice_level: spice,
    max_total_paise: maxTotalPaise,
    max_eta_minutes: maxEta,
    quantity,
    jain_only: diet === 'jain' || /\bjain\b/.test(lower),
    no_onion_garlic: /\bno\s+onion|without\s+onion|no\s+garlic|bina\s+pyaaz\b/.test(lower),
  };
}

function recordTool(
  trace: ToolTraceEntry[],
  toolName: string,
  label: string,
  inputSummary: Record<string, unknown>,
  fn: () => string
): { ok: true } | { ok: false; error: unknown } {
  const start = Date.now();
  try {
    const resultSummary = fn();
    trace.push({
      id: randomId('tr'),
      tool_name: toolName,
      label,
      status: 'completed',
      input_summary: inputSummary,
      result_summary: resultSummary,
      duration_ms: Date.now() - start,
    });
    return { ok: true };
  } catch (err) {
    const isPolicyBlock = err instanceof DomainError && err.statusCode >= 400 && err.statusCode < 500;
    trace.push({
      id: randomId('tr'),
      tool_name: toolName,
      label,
      status: isPolicyBlock ? 'blocked' : 'error',
      input_summary: inputSummary,
      result_summary: err instanceof Error ? err.message : 'Tool failed',
      duration_ms: Date.now() - start,
      error: err instanceof DomainError ? err.code : 'ERROR',
    });
    return { ok: false, error: err };
  }
}

export function listConversations(db: DatabaseSync, userId: string) {
  return db
    .prepare('SELECT id, title, state, updated_at, created_at FROM genie_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20')
    .all(userId) as Array<{ id: string; title: string; state: GenieState; updated_at: string; created_at: string }>;
}

export function getConversationWithMessages(db: DatabaseSync, userId: string, conversationId: string) {
  const conv = db
    .prepare('SELECT * FROM genie_conversations WHERE id = ? AND user_id = ?')
    .get(conversationId, userId) as StoredConversation | undefined;

  if (!conv) {
    throw new DomainError(404, 'NOT_FOUND', 'Conversation not found.');
  }

  const messages = db
    .prepare('SELECT id, role, content, tool_trace_json, metadata_json, created_at FROM genie_messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(conversationId) as Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    tool_trace_json: string;
    metadata_json: string;
    created_at: string;
  }>;

  return {
    id: conv.id,
    title: conv.title,
    state: conv.state,
    pending_confirmation_id: conv.pending_confirmation_id,
    updated_at: conv.updated_at,
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      tool_trace: JSON.parse(m.tool_trace_json) as ToolTraceEntry[],
      metadata: JSON.parse(m.metadata_json) as Record<string, unknown>,
      created_at: m.created_at,
    })),
  };
}

function getOrCreateConversation(db: DatabaseSync, userId: string, conversationId?: string, firstMessage?: string): StoredConversation {
  if (conversationId) {
    const existing = db
      .prepare('SELECT * FROM genie_conversations WHERE id = ? AND user_id = ?')
      .get(conversationId, userId) as StoredConversation | undefined;
    if (existing) return existing;
  }

  const id = randomId('conv');
  const now = new Date().toISOString();
  const title = firstMessage ? firstMessage.slice(0, 42) + (firstMessage.length > 42 ? '…' : '') : 'New Genie Chat';
  db.prepare(`
    INSERT INTO genie_conversations (id, user_id, title, state, context_json, pending_confirmation_id, pending_high_value_ack, created_at, updated_at)
    VALUES (?, ?, ?, 'COLLECTING_INTENT', '{}', NULL, 0, ?, ?)
  `).run(id, userId, title, now, now);

  return {
    id,
    user_id: userId,
    title,
    state: 'COLLECTING_INTENT',
    context_json: '{}',
    pending_confirmation_id: null,
    pending_high_value_ack: 0,
    created_at: now,
    updated_at: now,
  };
}

function saveTurnMessages(
  db: DatabaseSync,
  convId: string,
  userMessage: string,
  turn: GenieTurnResult,
  nextContext: ConversationContext
): void {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO genie_messages (id, conversation_id, role, content, tool_trace_json, metadata_json, created_at)
    VALUES (?, ?, 'user', ?, '[]', '{}', ?)
  `).run(randomId('msg'), convId, userMessage, now);

  const later = new Date(Date.now() + 2).toISOString();
  db.prepare(`
    INSERT INTO genie_messages (id, conversation_id, role, content, tool_trace_json, metadata_json, created_at)
    VALUES (?, ?, 'assistant', ?, ?, ?, ?)
  `).run(
    randomId('msg'),
    convId,
    turn.reply,
    JSON.stringify(turn.tool_trace),
    JSON.stringify({
      state: turn.state,
      recommendations: turn.recommendations,
      preview: turn.preview,
      order: turn.order,
      clarification: turn.clarification,
      high_value_prompt: turn.high_value_prompt,
    }),
    later
  );

  db.prepare(`
    UPDATE genie_conversations
    SET state = ?, context_json = ?, pending_confirmation_id = ?, pending_high_value_ack = ?, updated_at = ?
    WHERE id = ?
  `).run(
    turn.state,
    JSON.stringify(nextContext),
    nextContext.pending_confirmation_id ?? null,
    nextContext.high_value_step_acked ? 1 : 0,
    later,
    convId
  );
}

/**
 * Core Genie agent turn handler.
 * Uses the exact same backend domain services as /mcp.
 * Strict trust boundary: NEVER places an order without an explicit confirmation on a live preview.
 */
export function runGenieTurn(
  db: DatabaseSync,
  auth: AuthContext,
  input: { message: string; conversation_id?: string; action?: 'confirm_order' | 'confirm_high_value' | 'preview' }
): GenieTurnResult {
  const conv = getOrCreateConversation(db, auth.user.id, input.conversation_id, input.message);
  const ctx: ConversationContext = JSON.parse(conv.context_json || '{}');
  const trace: ToolTraceEntry[] = [];
  const lower = input.message.trim().toLowerCase();

  let state: GenieState = 'PRESENTING_OPTIONS';
  let reply = '';
  let recommendations: DishSearchResult[] = [];
  let preview: OrderPreview | null = null;
  let order: OrderView | null = null;
  let clarification: { question: string; options: string[] } | null = null;
  let cartUpdated = false;
  let highValuePrompt = false;
  let extractedIntent: GenieStructuredIntent | null = null;

  // ── 1. Explicit confirmation check (strict gate!) ──────────
  const isPositiveConfirmation =
    input.action === 'confirm_order' ||
    input.action === 'confirm_high_value' ||
    /^(yes|yep|yeah|sure|confirm|confirm\s+and\s+place|place\s+it|place\s+order|go\s+ahead|looks\s+good|haan|haa|ok\s+confirm|yes\s+confirm|i\s+confirm)/i.test(
      lower
    );

  if (conv.state === 'AWAITING_CONFIRMATION' && ctx.pending_confirmation_id && isPositiveConfirmation) {
    // High-value > ₹2,000 extra confirmation step!
    if (ctx.pending_high_value && !ctx.high_value_step_acked && input.action !== 'confirm_high_value' && !/above\s*₹?\s*2000|high[-\s]?value|yes\s*,\s*confirm\s+above/i.test(lower)) {
      ctx.high_value_step_acked = true;
      highValuePrompt = true;
      state = 'AWAITING_CONFIRMATION';
      const cart = viewCart(db, auth);
      reply = `⚠️ **Extra confirmation required (high-value order):** Your total is **${formatRupees(cart.pricing.total_paise)}**, which exceeds ₹2,000. Please click **"Confirm High-Value Order"** or reply **"Yes, confirm above ₹2,000"** to place this order.`;
      const result: GenieTurnResult = {
        conversation_id: conv.id,
        state,
        reply,
        tool_trace: trace,
        recommendations,
        preview,
        order,
        clarification,
        cart_updated: false,
        extracted_intent: null,
        high_value_prompt: true,
      };
      saveTurnMessages(db, conv.id, input.message, result, ctx);
      return result;
    }

    const stepRes = recordTool(
      trace,
      'place_order',
      'Placing verified order atomically',
      { confirmation_id: `${ctx.pending_confirmation_id.slice(0, 10)}…`, high_value_confirmed: Boolean(ctx.high_value_step_acked || input.action === 'confirm_high_value') },
      () => {
        order = placeOrder(db, auth, {
          confirmation_id: ctx.pending_confirmation_id!,
          idempotency_key: `genie_${conv.id}_${ctx.pending_confirmation_id}`,
          high_value_confirmed: Boolean(ctx.high_value_step_acked || input.action === 'confirm_high_value'),
        });
        return `Order ${order.id} placed (${formatRupees(order.total_paise)})`;
      }
    );

    if (stepRes.ok && order) {
      const placedOrder = order as OrderView;
      ctx.pending_confirmation_id = null;
      ctx.pending_high_value = false;
      ctx.high_value_step_acked = false;
      ctx.last_order_id = placedOrder.id;
      state = 'ORDER_TRACKING';
      cartUpdated = true;
      reply = `Done! Your order **${placedOrder.id}** from **${placedOrder.restaurant_name}** has been placed for **${formatRupees(placedOrder.total_paise)}**.\n\nEstimated delivery: **${placedOrder.eta_min_minutes}–${placedOrder.eta_max_minutes} mins** to ${placedOrder.address.area}. Note: live order status updates use our **order lifecycle simulator**.`;
    } else {
      ctx.pending_confirmation_id = null;
      ctx.pending_high_value = false;
      ctx.high_value_step_acked = false;
      state = 'ERROR_RECOVERY';
      const errObj = stepRes.ok ? null : stepRes.error;
      const msg = errObj instanceof Error ? errObj.message : 'Unable to place order.';
      reply = `I couldn't place the order safely: **${msg}**\n\nPlease review your cart and generate a fresh preview before confirming.`;
    }

    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: cartUpdated,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // ── 2. Explicit Preview Request ────────────────────────────
  if (
    input.action === 'preview' ||
    /\b(preview|checkout|check\s+out|review\s+(my\s+)?(cart|order)|ready\s+to\s+order|place\s+(my\s+)?order)\b/i.test(lower)
  ) {
    const stepRes = recordTool(
      trace,
      'preview_order',
      'Creating verified order preview',
      { address_id: auth.defaultAddress?.id ?? 'default' },
      () => {
        preview = previewOrder(db, auth);
        return `Total ${formatRupees(preview.pricing.total_paise)} · Confirmation expires in 10m`;
      }
    );

    if (stepRes.ok && preview) {
      const p = preview as OrderPreview;
      ctx.pending_confirmation_id = p.confirmation_id;
      ctx.pending_high_value = p.high_value_confirmation_required;
      ctx.high_value_step_acked = false;
      state = 'AWAITING_CONFIRMATION';
      highValuePrompt = p.high_value_confirmation_required;
      reply = `Here's your verified order preview from **${p.restaurant.name}**:\n\n${p.confirmation_prompt}\n\n_(Reply **"Yes, confirm"** or click the button below. Nothing is placed until you approve.)_`;
    } else {
      state = 'CART_REVIEW';
      const errObj = stepRes.ok ? null : stepRes.error;
      const msg = errObj instanceof Error ? errObj.message : 'Cart cannot be previewed yet.';
      reply = `I can't create an order preview yet: ${msg}`;
    }

    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: false,
      extracted_intent: null,
      high_value_prompt: highValuePrompt,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // ── 3. Order Tracking / Cancellation Intent ────────────────
  if (/\b(track|status|where\s+is\s+my\s+order)\b/i.test(lower)) {
    let orders: OrderView[] = [];
    recordTool(trace, 'track_order', 'Checking your order status', {}, () => {
      orders = listUserOrders(db, auth);
      return `Found ${orders.length} order(s)`;
    });

    if (orders.length === 0) {
      state = 'COLLECTING_INTENT';
      reply = `You don't have any orders yet. Tell me what you're craving and I'll help you build a safe cart!`;
    } else {
      order = orders[0];
      state = 'ORDER_TRACKING';
      reply = `Your latest order **${order.id}** from **${order.restaurant_name}** is currently **${order.status.replace(/_/g, ' ')}** (${formatRupees(order.total_paise)}). Estimated delivery: ${order.eta_min_minutes}–${order.eta_max_minutes} mins (simulated tracking).`;
    }

    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: false,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  if (/\bcancel\s+(my\s+)?order\b/i.test(lower)) {
    const latest = listUserOrders(db, auth)[0];
    if (!latest) {
      state = 'ERROR_RECOVERY';
      reply = `I couldn't find an active order to cancel.`;
    } else {
      const res = recordTool(
        trace,
        'cancel_order',
        'Requesting backend cancellation check',
        { order_id: latest.id },
        () => {
          order = cancelOrder(db, auth, latest.id, 'Requested via Genie chat');
          return `Order ${latest.id} cancelled`;
        }
      );
      if (res.ok && order) {
        state = 'ORDER_TRACKING';
        reply = `Order **${latest.id}** has been cancelled successfully.`;
      } else {
        state = 'ERROR_RECOVERY';
        const errObj = res.ok ? null : res.error;
        reply = errObj instanceof Error ? errObj.message : 'Cancellation is not allowed for this order.';
      }
    }

    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: false,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // ── 4. Clear cart ──────────────────────────────────────────
  if (/\b(clear|empty)\s+(my\s+)?cart\b/i.test(lower)) {
    recordTool(trace, 'view_cart', 'Clearing your shared cart', {}, () => {
      clearCart(db, auth);
      return 'Cart cleared';
    });
    ctx.pending_confirmation_id = null;
    ctx.pending_high_value = false;
    state = 'COLLECTING_INTENT';
    reply = `I've cleared your cart. Ready whenever you want to start a fresh order!`;
    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: true,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // ── 5. View Cart Intent ────────────────────────────────────
  if (/^(show|view|what'?s\s+in)\s+(my\s+)?cart/i.test(lower)) {
    const cart = viewCart(db, auth);
    recordTool(trace, 'view_cart', 'Loading your shared cart', {}, () =>
      cart.items.length > 0 ? `${cart.item_count} item(s) · Total ${formatRupees(cart.pricing.total_paise)}` : 'Cart is empty'
    );
    state = 'CART_REVIEW';
    reply =
      cart.items.length === 0
        ? `Your cart is currently empty. Ask me for something delicious — e.g. *"Spicy vegetarian dinner under ₹300"*.`
        : `You have **${cart.item_count} item(s)** from **${cart.restaurant?.name}**. Subtotal is ${formatRupees(cart.pricing.subtotal_paise)}, final payable total (with fees & GST) is **${formatRupees(cart.pricing.total_paise)}**. Would you like to preview and confirm the order?`;
    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: false,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // ── 6. Multi-turn Cart Edits ("make it two", "remove ...", "keep it under ₹250") ──
  const cartBefore = viewCart(db, auth);
  const qtyEditMatch = lower.match(/\b(?:make\s+it|change\s+quantity\s+to|set\s+quantity\s+to|qty)\s*(\d|one|two|three|four|five|do|ek|teen)\b/i);
  if (qtyEditMatch && cartBefore.items.length > 0) {
    const targetQty = NUMBER_WORDS[qtyEditMatch[1]] ?? Number(qtyEditMatch[1]);
    const targetItem = cartBefore.items[cartBefore.items.length - 1];
    const editRes = recordTool(
      trace,
      'add_to_cart',
      `Updating "${targetItem.dish_name}" quantity to ${targetQty}`,
      { dish_id: targetItem.dish_id, quantity: targetQty },
      () => {
        const updated = updateCartItemQuantity(db, auth, targetItem.id, targetQty);
        return `New total ${formatRupees(updated.pricing.total_paise)} (incl. fees & GST)`;
      }
    );
    if (editRes.ok) {
      const updated = viewCart(db, auth);
      ctx.pending_confirmation_id = null;
      ctx.high_value_step_acked = false;
      cartUpdated = true;
      state = 'CART_REVIEW';
      const budgetNote =
        updated.pricing.budget_paise !== null && !updated.pricing.within_budget
          ? `\n\n⚠️ Heads up: total **${formatRupees(updated.pricing.total_paise)}** is above your default budget of ${formatRupees(updated.pricing.budget_paise)}.`
          : '';
      const hvNote =
        updated.pricing.total_paise > HIGH_VALUE_THRESHOLD_PAISE
          ? `\n\nℹ️ Since this order exceeds ₹2,000, I'll ask for an extra confirmation step before placing it.`
          : '';
      reply = `Updated **${targetItem.dish_name}** to quantity **${targetQty}**. Your updated total (including fees & GST) is **${formatRupees(updated.pricing.total_paise)}**. Any previous preview has been invalidated.${budgetNote}${hvNote}\n\nSay **"preview order"** when you're ready to review!`;
    } else {
      state = 'ERROR_RECOVERY';
      const errObj = editRes.ok ? null : editRes.error;
      reply = errObj instanceof Error ? errObj.message : 'Could not update quantity.';
    }
    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: cartUpdated,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // Remove item from cart
  if (/\bremove\b/i.test(lower) && cartBefore.items.length > 0) {
    const matched = cartBefore.items.find((i) =>
      i.dish_name.toLowerCase().split(/\s+/).some((w) => w.length > 3 && lower.includes(w))
    ) ?? cartBefore.items[cartBefore.items.length - 1];
    recordTool(trace, 'view_cart', `Removing "${matched.dish_name}"`, { dish_id: matched.dish_id }, () => {
      removeCartItem(db, auth, matched.id);
      return 'Item removed';
    });
    ctx.pending_confirmation_id = null;
    cartUpdated = true;
    state = 'EDITING_CART';
    reply = `Removed **${matched.dish_name}** from your cart. Previous preview (if any) was invalidated.`;
    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: true,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // ── 7. Repeat Last Order Intent ────────────────────────────
  if (/\brepeat\s+(my\s+)?last\s+order\b/i.test(lower)) {
    const past = listUserOrders(db, auth);
    if (past.length === 0) {
      state = 'COLLECTING_INTENT';
      reply = `You don't have a past order yet to repeat. Tell me what cuisine or spice level you'd like today!`;
    } else {
      const last = past[0];
      let added = 0;
      const errors: string[] = [];
      recordTool(trace, 'add_to_cart', `Re-adding items from ${last.id}`, { order_id: last.id }, () => {
        clearCart(db, auth);
        for (const item of last.items) {
          try {
            addToCart(db, auth, { dish_id: item.dish_id, quantity: item.quantity });
            added++;
          } catch (e) {
            errors.push(e instanceof Error ? e.message : item.dish_name);
          }
        }
        return `Re-added ${added}/${last.items.length} item(s)`;
      });
      cartUpdated = added > 0;
      state = cartUpdated ? 'CART_REVIEW' : 'ERROR_RECOVERY';
      reply = cartUpdated
        ? `I re-added **${added}** item(s) from **${last.restaurant_name}** to your cart${errors.length ? ` (skipped: ${errors.join('; ')})` : ''}. Ready to **preview order**?`
        : `I couldn't repeat that order: ${errors.join('; ')}`;
    }
    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: cartUpdated,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // ── 8. Add a drink / companion dish to existing cart ───────
  if (/\b(add\s+a?\s*drink|goes\s+with\s+this|beverage|dessert|something\s+sweet)\b/i.test(lower) && cartBefore.restaurant) {
    const restId = cartBefore.restaurant.id;
    let menuDishes: DishSearchResult[] = [];
    recordTool(
      trace,
      'get_menu',
      `Checking pairings at ${cartBefore.restaurant.name}`,
      { restaurant_id: restId },
      () => {
        const menu = getRestaurantMenu(db, auth, restId);
        const wantDessert = /\bdessert|sweet\b/i.test(lower);
        menuDishes = menu.dishes.filter(
          (d) => d.eligible && (wantDessert ? d.category === 'Desserts' : d.category === 'Beverages')
        );
        return `Found ${menuDishes.length} compatible pairing(s)`;
      }
    );
    recommendations = menuDishes.slice(0, 4);
    state = 'PRESENTING_OPTIONS';
    reply =
      recommendations.length > 0
        ? `Here are verified **${/\bdessert|sweet\b/i.test(lower) ? 'desserts' : 'drinks'}** from **${cartBefore.restaurant.name}** that match your profile:`
        : `I checked **${cartBefore.restaurant.name}**'s menu, and there aren't any eligible pairings in that category right now.`;
    const result: GenieTurnResult = {
      conversation_id: conv.id,
      state,
      reply,
      tool_trace: trace,
      recommendations,
      preview,
      order,
      clarification,
      cart_updated: false,
      extracted_intent: null,
      high_value_prompt: false,
    };
    saveTurnMessages(db, conv.id, input.message, result, ctx);
    return result;
  }

  // ── 9. Direct "add <dish>" or picking from previous recommendations ─
  const isAddRequest = /\b(add|choose|pick|select|i'?ll\s+take|go\s+with)\b/i.test(lower);
  if (isAddRequest && ctx.last_recommendations?.length) {
    const picked = ctx.last_recommendations.find((d) =>
      d.name.toLowerCase().split(/\s+/).some((w) => w.length > 3 && lower.includes(w))
    ) ?? (/\b(first|1st|option\s*1)\b/i.test(lower) ? ctx.last_recommendations[0] : undefined)
      ?? (/\b(second|2nd|option\s*2)\b/i.test(lower) ? ctx.last_recommendations[1] : undefined);

    if (picked) {
      const qtyIntent = extractIntent(input.message, auth.profile);
      const qty = qtyIntent.quantity ?? 1;
      const addRes = recordTool(
        trace,
        'add_to_cart',
        `Validating & adding "${picked.name}"`,
        { dish_id: picked.id, quantity: qty },
        () => {
          const updated = addToCart(db, auth, { dish_id: picked.id, quantity: qty });
          return `Added x${qty} · Total ${formatRupees(updated.pricing.total_paise)}`;
        }
      );
      if (addRes.ok) {
        const updated = viewCart(db, auth);
        cartUpdated = true;
        ctx.pending_confirmation_id = null;
        state = 'CART_REVIEW';
        reply = `Added **${picked.name} × ${qty}** to your shared cart! Final payable total (with delivery fee, platform fee & GST) is **${formatRupees(updated.pricing.total_paise)}**.\n\nWould you like to add a drink, adjust quantity, or **preview order**?`;
      } else {
        state = 'ERROR_RECOVERY';
        reply = `Blocked by safety policy: **${addRes.error instanceof Error ? addRes.error.message : 'Unable to add dish'}**`;
      }
      const result: GenieTurnResult = {
        conversation_id: conv.id,
        state,
        reply,
        tool_trace: trace,
        recommendations,
        preview,
        order,
        clarification,
        cart_updated: cartUpdated,
        extracted_intent: null,
        high_value_prompt: false,
      };
      saveTurnMessages(db, conv.id, input.message, result, ctx);
      return result;
    }
  }

  // ── 10. Natural-language discovery & strict filtering ──────
  const isFollowUpRefinement = /\b(actually|instead|also|less\s+spicy|under|below|no\s+|without)\b/i.test(lower);
  const intent = extractIntent(input.message, auth.profile, isFollowUpRefinement ? ctx.last_intent : undefined);
  extractedIntent = intent;
  ctx.last_intent = intent;

  // Check if user is asking for a specific known unsafe dish directly (e.g. peanut dish / unknown allergen)
  let searchResult = searchRestaurants(db, auth, {
    city: intent.city,
    cuisine: intent.cuisine,
    query: intent.query,
    diet: intent.diet,
    spice_level: intent.spice_level,
    max_price_paise: intent.max_total_paise,
    max_eta_minutes: intent.max_eta_minutes,
    exclude_allergens: intent.exclude_allergens,
    open_now: true,
  });

  recordTool(
    trace,
    'search_restaurants',
    `Searching open restaurants in ${intent.city ?? auth.profile.city}`,
    {
      city: intent.city ?? auth.profile.city,
      diet: auth.profile.diet ?? intent.diet ?? 'any',
      allergens_excluded: intent.exclude_allergens,
      spice_level: intent.spice_level ?? 'any',
      max_total_paise: intent.max_total_paise ?? null,
      max_eta_minutes: intent.max_eta_minutes ?? null,
    },
    () => `Matched ${searchResult.total_count} open restaurant(s)`
  );

  // Check if user specifically asked about a dish that was blocked by allergens/diet/budget/closed!
  let blockedExplanation = '';
  if (intent.query) {
    const allMatches = searchDishes(db, auth, {
      city: intent.city,
      query: intent.query,
      open_now: false,
      limit: 5,
    });
    const blocked = allMatches.filter((d) => !d.eligible);
    if (blocked.length > 0 && searchResult.restaurants.length === 0) {
      blockedExplanation = blocked
        .slice(0, 2)
        .map((b) => `- **${b.name}** (${b.restaurant_name}): ${b.rejection_reasons[0]}`)
        .join('\n');
    } else if (intent.max_total_paise && searchResult.restaurants.length === 0) {
      const overBudget = allMatches.filter(
        (d) => d.eligible && d.estimated_total_paise > intent.max_total_paise!
      );
      if (overBudget.length > 0) {
        blockedExplanation = overBudget
          .slice(0, 2)
          .map(
            (b) =>
              `- **${b.name}** is ${formatRupees(b.price_paise)} on the menu, but its **total payable (with fees & GST) is ${formatRupees(b.estimated_total_paise)}**, which exceeds ${formatRupees(intent.max_total_paise!)}.`
          )
          .join('\n');
      }
    }
  }

  // Collect compliant dishes from matched restaurants
  const collected: DishSearchResult[] = [];
  for (const r of searchResult.restaurants) {
    for (const d of r.sample_dishes) {
      collected.push(d);
    }
  }

  // Budget re-evaluation notice if cart exists and user lowered budget ("actually keep it under ₹250")
  if (intent.max_total_paise && cartBefore.items.length > 0 && cartBefore.pricing.total_paise > intent.max_total_paise && /\bactually|keep\s+it\b/i.test(lower)) {
    recommendations = collected.slice(0, 4);
    state = 'EDITING_CART';
    reply = `Your current cart total (with fees & GST) is **${formatRupees(cartBefore.pricing.total_paise)}**, which exceeds your new budget of **${formatRupees(intent.max_total_paise)}**.\n\nHere are compliant alternatives whose **final payable total** fits under **${formatRupees(intent.max_total_paise)}** (I haven't removed anything from your cart yet):`;
  } else if (collected.length > 0) {
    recommendations = collected.slice(0, 5);
    ctx.last_recommendations = recommendations.map((d) => ({
      id: d.id,
      name: d.name,
      restaurant_id: d.restaurant_id,
      price_paise: d.price_paise,
    }));
    state = 'PRESENTING_OPTIONS';

    const filtersSummary: string[] = [];
    if (auth.profile.diet || intent.diet) filtersSummary.push((intent.diet ?? auth.profile.diet)!.toUpperCase());
    if (intent.spice_level) filtersSummary.push(`${intent.spice_level} spice`);
    if (intent.max_total_paise) filtersSummary.push(`total ≤ ${formatRupees(intent.max_total_paise)} (incl. fees & GST)`);
    if (intent.max_eta_minutes) filtersSummary.push(`ETA ≤ ${intent.max_eta_minutes}m`);
    if (intent.exclude_allergens.length > 0) filtersSummary.push(`no ${intent.exclude_allergens.join('/')}`);

    reply = `I found **${recommendations.length} verified option(s)** in **${intent.city ?? auth.profile.city}** matching ${filtersSummary.length ? `**${filtersSummary.join(' · ')}**` : 'your profile'}.\n\nPrices below show both menu price and **estimated payable total** (delivery fee + ₹6 platform fee + 5% GST). Tap **Add** on any dish to add it to your shared cart!`;
    if (recommendations.length > 2) {
      clarification = {
        question: 'Would you like to narrow this down?',
        options: ['Add the top pick', 'Show mild options', 'Preview my cart'],
      };
    }
  } else {
    state = 'PRESENTING_OPTIONS';
    reply = `I couldn't find an open match satisfying every constraint at once.`;
    if (blockedExplanation) {
      reply += `\n\nHere's why matching items were excluded:\n${blockedExplanation}`;
    }
    reply += `\n\nSafety rules (diet & allergens) are never relaxed. Would you like to relax a non-safety filter like **budget**, **spice level**, or **ETA**?`;
    clarification = {
      question: 'Which filter should I relax?',
      options: ['Increase budget by ₹100', 'Show any spice level', 'Allow up to 45 mins'],
    };

    // Offer safe fallback suggestions (without relaxing diet/allergens!)
    const safeFallbacks = searchRestaurants(db, auth, {
      city: intent.city,
      diet: intent.diet,
      exclude_allergens: intent.exclude_allergens,
      open_now: true,
    });
    recommendations = safeFallbacks.restaurants.flatMap((r) => r.sample_dishes).slice(0, 3);
    if (recommendations.length > 0) {
      reply += `\n\nSafe, verified alternatives available right now (some may exceed your earlier budget or spice filter):`;
    }
  }

  const result: GenieTurnResult = {
    conversation_id: conv.id,
    state,
    reply,
    tool_trace: trace,
    recommendations,
    preview,
    order,
    clarification,
    cart_updated: cartUpdated,
    extracted_intent: extractedIntent,
    high_value_prompt: highValuePrompt,
  };
  saveTurnMessages(db, conv.id, input.message, result, ctx);
  return result;
}
