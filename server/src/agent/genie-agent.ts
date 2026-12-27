
import type { Pool } from 'pg';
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
import {
  cancelOrder,
  listUserOrders,
  placeOrder,
  previewOrder,
} from '../services/order-service.js';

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
  pending_high_value_ack: boolean;
  created_at: string;
  updated_at: string;
}

interface ConversationContext {
  last_intent?: GenieStructuredIntent;
  last_recommendations?: Array<{
    id: string;
    name: string;
    restaurant_id: string;
    price_paise: number;
  }>;
  pending_confirmation_id?: string | null;
  pending_high_value?: boolean;
  high_value_step_acked?: boolean;
  last_order_id?: string | null;
}

const KNOWN_CUISINES = [
  'biryani', 'south indian', 'north indian', 'pizza', 'chinese',
  'healthy', 'snacks', 'desserts', 'beverages',
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  do: 2, ek: 1, teen: 3,
};

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  try {
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function extractIntent(
  message: string,
  profile: AuthContext['profile'],
  prev?: GenieStructuredIntent
): GenieStructuredIntent {
  const lower = message.toLowerCase();

  let diet: DietType | undefined = prev?.diet;
  if (/\bjain\b/.test(lower)) diet = 'jain';
  else if (/\beggetarian\b|\begg\s+only\b|\bwith\s+egg\b/.test(lower)) diet = 'eggetarian';
  else if (/\bnon[-\s]?veg\b|\bchicken\b|\bmutton\b|\bfish\b/.test(lower)) diet = 'nonveg';
  else if (/\bveg\b|\bvegetarian\b|\bpure\s*veg\b/.test(lower)) diet = 'veg';

  let spice: SpiceLevel | undefined = prev?.spice_level;
  if (/\bspicy\b|\bhot\b|\bfiery\b|\bteekha\b|\btikha\b|\bmirchi\b|\bschezwan\b|\bperi[-\s]?peri\b/.test(lower)) {
    spice = 'hot';
  } else if (/\bless\s+spicy\b|\bmild\b|\bnot\s+spicy\b|\blight\s+spice\b|\bsweet\b|\bkam\s+teekha\b/.test(lower)) {
    spice = 'mild';
  } else if (/\bmedium\s+spice\b|\bmoderate\b/.test(lower)) {
    spice = 'medium';
  }

  let maxTotalPaise = prev?.max_total_paise;
  const budgetMatch =
    lower.match(/(?:under|below|within|max|budget|upto|up\s+to|less\s+than|keep\s+it\s+under|<=?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/i) ??
    lower.match(/(?:₹|rs\.?|inr)\s*(\d{2,5})\s*(?:max|budget|ke\s+andar|only|or\s+less)?/i) ??
    lower.match(/(\d{2,5})\s*(?:rupees|rs|inr)?\s*ke\s+andar/i);
  if (budgetMatch) maxTotalPaise = Number(budgetMatch[1]) * 100;

  let maxEta = prev?.max_eta_minutes;
  const etaMatch = lower.match(/(?:in|under|within|max|less\s+than)?\s*(\d{1,3})\s*(?:min|mins|minutes|m)\b/i);
  if (etaMatch) {
    const value = Number(etaMatch[1]);
    if (value >= 10 && value <= 120) maxEta = value;
  }

  const extraAllergens = new Set<string>(prev?.exclude_allergens ?? []);
  const allergenKeywords = [
    'peanut', 'peanuts', 'groundnut', 'dairy', 'milk', 'lactose',
    'tree nut', 'cashew', 'almond', 'soy', 'soya', 'wheat',
    'gluten', 'egg', 'sesame', 'shellfish', 'fish', 'mustard',
  ];

  for (const keyword of allergenKeywords) {
    const pattern = new RegExp(
      `(?:no|without|exclude|avoid|free\\s+of|allergic\\s+to|bina)\\s+${keyword}\\b`,
      'i'
    );
    if (pattern.test(lower)) extraAllergens.add(normalizeAllergen(keyword));
  }

  let city = prev?.city ?? profile.city;
  for (const supportedCity of SUPPORTED_CITIES) {
    if (lower.includes(supportedCity.toLowerCase())) {
      city = supportedCity;
      break;
    }
  }

  let cuisine: string | undefined;
  for (const knownCuisine of KNOWN_CUISINES) {
    if (lower.includes(knownCuisine)) {
      cuisine = knownCuisine;
      break;
    }
  }

  let quantity = 1;
  const quantityMatch = lower.match(/\b(?:make\s+it|x|qty|quantity|add|order)\s*(\d{1,2})\b/i);
  if (quantityMatch) {
    quantity = Math.max(1, Math.min(20, Number(quantityMatch[1])));
  } else {
    for (const [word, number] of Object.entries(NUMBER_WORDS)) {
      if (new RegExp(`\\b(?:make\\s+it|for|add)\\s+${word}\\b`, 'i').test(lower)) {
        quantity = number;
        break;
      }
    }
  }

  const queryTerms: string[] = [];
  const dishKeywords = [
    'biryani', 'dosa', 'idli', 'paneer', 'chana', 'khichdi', 'dal',
    'pizza', 'noodles', 'brownie', 'gulab jamun', 'jamun', 'chaas',
    'coffee', 'nimbu', 'drink', 'beverage', 'dessert', 'sweet',
    'misal', 'pav bhaji', 'thali', 'bowl', 'roll', 'chicken',
    'egg', 'kofta', 'kung pao', 'salan', 'feast',
  ];
  for (const keyword of dishKeywords) {
    if (lower.includes(keyword)) queryTerms.push(keyword);
  }

  return {
    query: queryTerms.length ? queryTerms.join(' ') : undefined,
    city,
    cuisine,
    diet,
    exclude_allergens: normalizeAllergenList([
      ...profile.allergens,
      ...Array.from(extraAllergens),
    ]),
    spice_level: spice,
    max_total_paise: maxTotalPaise,
    max_eta_minutes: maxEta,
    quantity,
    jain_only: diet === 'jain' || /\bjain\b/.test(lower),
    no_onion_garlic: /\bno\s+onion|without\s+onion|no\s+garlic|bina\s+pyaaz\b/.test(lower),
  };
}

async function recordTool(
  trace: ToolTraceEntry[],
  toolName: string,
  label: string,
  inputSummary: Record<string, unknown>,
  fn: () => Promise<string> | string
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  const start = Date.now();

  try {
    const resultSummary = await fn();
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
  } catch (error) {
    const blocked =
      error instanceof DomainError &&
      error.statusCode >= 400 &&
      error.statusCode < 500;

    trace.push({
      id: randomId('tr'),
      tool_name: toolName,
      label,
      status: blocked ? 'blocked' : 'error',
      input_summary: inputSummary,
      result_summary: error instanceof Error ? error.message : 'Tool failed',
      duration_ms: Date.now() - start,
      error: error instanceof DomainError ? error.code : 'ERROR',
    });
    return { ok: false, error };
  }
}

export async function listConversations(db: Pool, userId: string) {
  const result = await db.query<{
    id: string;
    title: string;
    state: GenieState;
    updated_at: string;
    created_at: string;
  }>(
    `SELECT id, title, state, updated_at, created_at
     FROM genie_conversations
     WHERE user_id = $1
     ORDER BY updated_at DESC
     LIMIT 20`,
    [userId]
  );

  return result.rows;
}

export async function getConversationWithMessages(
  db: Pool,
  userId: string,
  conversationId: string
) {
  const conversationResult = await db.query<StoredConversation>(
    `SELECT * FROM genie_conversations
     WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  );

  const conversation = conversationResult.rows[0];
  if (!conversation) {
    throw new DomainError(404, 'NOT_FOUND', 'Conversation not found.');
  }

  const messageResult = await db.query<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    tool_trace_json: string;
    metadata_json: string;
    created_at: string;
  }>(
    `SELECT id, role, content, tool_trace_json, metadata_json, created_at
     FROM genie_messages
     WHERE conversation_id = $1
     ORDER BY created_at ASC`,
    [conversationId]
  );

  return {
    id: conversation.id,
    title: conversation.title,
    state: conversation.state,
    pending_confirmation_id: conversation.pending_confirmation_id,
    updated_at: conversation.updated_at,
    messages: messageResult.rows.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      tool_trace: parseJson<ToolTraceEntry[]>(message.tool_trace_json, []),
      metadata: parseJson<Record<string, unknown>>(message.metadata_json, {}),
      created_at: message.created_at,
    })),
  };
}

async function getOrCreateConversation(
  db: Pool,
  userId: string,
  conversationId?: string,
  firstMessage?: string
): Promise<StoredConversation> {
  if (conversationId) {
    const existing = await db.query<StoredConversation>(
      `SELECT * FROM genie_conversations
       WHERE id = $1 AND user_id = $2`,
      [conversationId, userId]
    );
    if (existing.rows[0]) return existing.rows[0];
  }

  const id = randomId('conv');
  const now = new Date().toISOString();
  const title = firstMessage
    ? firstMessage.slice(0, 42) + (firstMessage.length > 42 ? '…' : '')
    : 'New Genie Chat';

  const result = await db.query<StoredConversation>(
    `INSERT INTO genie_conversations (
       id, user_id, title, state, context_json,
       pending_confirmation_id, pending_high_value_ack,
       created_at, updated_at
     )
     VALUES ($1, $2, $3, 'COLLECTING_INTENT', '{}', NULL, FALSE, $4, $4)
     RETURNING *`,
    [id, userId, title, now]
  );

  return result.rows[0];
}

async function saveTurnMessages(
  db: Pool,
  conversationId: string,
  userMessage: string,
  turn: GenieTurnResult,
  nextContext: ConversationContext
): Promise<void> {
  const now = new Date().toISOString();
  const later = new Date(Date.now() + 2).toISOString();

  await db.query(
    `INSERT INTO genie_messages
      (id, conversation_id, role, content, tool_trace_json, metadata_json, created_at)
     VALUES ($1, $2, 'user', $3, '[]', '{}', $4)`,
    [randomId('msg'), conversationId, userMessage, now]
  );

  await db.query(
    `INSERT INTO genie_messages
      (id, conversation_id, role, content, tool_trace_json, metadata_json, created_at)
     VALUES ($1, $2, 'assistant', $3, $4, $5, $6)`,
    [
      randomId('msg'),
      conversationId,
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
      later,
    ]
  );

  await db.query(
    `UPDATE genie_conversations
     SET state = $1,
         context_json = $2,
         pending_confirmation_id = $3,
         pending_high_value_ack = $4,
         updated_at = $5
     WHERE id = $6`,
    [
      turn.state,
      JSON.stringify(nextContext),
      nextContext.pending_confirmation_id ?? null,
      Boolean(nextContext.high_value_step_acked),
      later,
      conversationId,
    ]
  );
}

export async function runGenieTurn(
  db: Pool,
  auth: AuthContext,
  input: {
    message: string;
    conversation_id?: string;
    action?: 'confirm_order' | 'confirm_high_value' | 'preview';
  }
): Promise<GenieTurnResult> {
  const conversation = await getOrCreateConversation(
    db,
    auth.user.id,
    input.conversation_id,
    input.message
  );

  const context = parseJson<ConversationContext>(conversation.context_json, {});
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

  const isPositiveConfirmation =
    input.action === 'confirm_order' ||
    input.action === 'confirm_high_value' ||
    /^(yes|yep|yeah|sure|confirm|confirm\s+and\s+place|place\s+it|place\s+order|go\s+ahead|looks\s+good|haan|haa|ok\s+confirm|yes\s+confirm|i\s+confirm)/i.test(lower);

  // Explicit order confirmation.
  if (
    conversation.state === 'AWAITING_CONFIRMATION' &&
    context.pending_confirmation_id &&
    isPositiveConfirmation
  ) {
    if (
      context.pending_high_value &&
      !context.high_value_step_acked &&
      input.action !== 'confirm_high_value' &&
      !/above\s*₹?\s*2000|high[-\s]?value|yes\s*,\s*confirm\s+above/i.test(lower)
    ) {
      context.high_value_step_acked = true;
      highValuePrompt = true;
      state = 'AWAITING_CONFIRMATION';

      const cart = await viewCart(db, auth);
      reply = `⚠️ **Extra confirmation required (high-value order):** Your total is **${formatRupees(cart.pricing.total_paise)}**, which exceeds ₹2,000. Please click **"Confirm High-Value Order"** or reply **"Yes, confirm above ₹2,000"** to place this order.`;

      const result: GenieTurnResult = {
        conversation_id: conversation.id,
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

      await saveTurnMessages(db, conversation.id, input.message, result, context);
      return result;
    }

    const placement = await recordTool(
      trace,
      'place_order',
      'Placing verified order atomically',
      {
        confirmation_id: `${context.pending_confirmation_id.slice(0, 10)}…`,
        high_value_confirmed: Boolean(
          context.high_value_step_acked || input.action === 'confirm_high_value'
        ),
      },
      async () => {
        order = await placeOrder(db, auth, {
          confirmation_id: context.pending_confirmation_id!,
          idempotency_key: `genie_${conversation.id}_${context.pending_confirmation_id}`,
          high_value_confirmed: Boolean(
            context.high_value_step_acked || input.action === 'confirm_high_value'
          ),
        });
        return `Order ${order.id} placed (${formatRupees(order.total_paise)})`;
      }
    );

    if (placement.ok && order) {
      context.pending_confirmation_id = null;
      context.pending_high_value = false;
      context.high_value_step_acked = false;
      context.last_order_id = order.id;
      state = 'ORDER_TRACKING';
      cartUpdated = true;
      reply = `Done! Your order **${order.id}** from **${order.restaurant_name}** has been placed for **${formatRupees(order.total_paise)}**.\n\nEstimated delivery: **${order.eta_min_minutes}–${order.eta_max_minutes} mins** to ${order.address.area}. Note: live order status updates use our **order lifecycle simulator**.`;
    } else {
      context.pending_confirmation_id = null;
      context.pending_high_value = false;
      context.high_value_step_acked = false;
      state = 'ERROR_RECOVERY';
      const error = placement.ok ? null : placement.error;
      reply = `I couldn't place the order safely: **${error instanceof Error ? error.message : 'Unable to place order.'}**\n\nPlease review your cart and generate a fresh preview before confirming.`;
    }

    const result: GenieTurnResult = {
      conversation_id: conversation.id,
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
    await saveTurnMessages(db, conversation.id, input.message, result, context);
    return result;
  }

  // Preview and checkout.
  if (
    input.action === 'preview' ||
    /\b(preview|checkout|check\s+out|review\s+(my\s+)?(cart|order)|ready\s+to\s+order|place\s+(my\s+)?order)\b/i.test(lower)
  ) {
    const result = await recordTool(
      trace,
      'preview_order',
      'Creating verified order preview',
      { address_id: auth.defaultAddress?.id ?? 'default' },
      async () => {
        preview = await previewOrder(db, auth);
        return `Total ${formatRupees(preview.pricing.total_paise)} · Confirmation expires in 10m`;
      }
    );

    if (result.ok && preview) {
      context.pending_confirmation_id = preview.confirmation_id;
      context.pending_high_value = preview.high_value_confirmation_required;
      context.high_value_step_acked = false;
      state = 'AWAITING_CONFIRMATION';
      highValuePrompt = preview.high_value_confirmation_required;
      reply = `Here's your verified order preview from **${preview.restaurant.name}**:\n\n${preview.confirmation_prompt}\n\n_(Reply **"Yes, confirm"** or click the button below. Nothing is placed until you approve.)_`;
    } else {
      state = 'CART_REVIEW';
      reply = `I can't create an order preview yet: ${result.ok ? 'Cart cannot be previewed yet.' : result.error instanceof Error ? result.error.message : 'Unknown error'}`;
    }

    const turn: GenieTurnResult = {
      conversation_id: conversation.id,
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
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  // Track orders.
  if (/\b(track|status|where\s+is\s+my\s+order)\b/i.test(lower)) {
    const result = await recordTool(
      trace,
      'track_order',
      'Checking your order status',
      {},
      async () => {
        const orders = await listUserOrders(db, auth);
        order = orders[0] ?? null;
        return `Found ${orders.length} order(s)`;
      }
    );

    const orders = result.ok ? await listUserOrders(db, auth) : [];
    order = orders[0] ?? null;

    if (!order) {
      state = 'COLLECTING_INTENT';
      reply = `You don't have any orders yet. Tell me what you're craving and I'll help you build a safe cart!`;
    } else {
      state = 'ORDER_TRACKING';
      reply = `Your latest order **${order.id}** from **${order.restaurant_name}** is currently **${order.status.replace(/_/g, ' ')}** (${formatRupees(order.total_paise)}). Estimated delivery: ${order.eta_min_minutes}–${order.eta_max_minutes} mins (simulated tracking).`;
    }

    const turn: GenieTurnResult = {
      conversation_id: conversation.id, state, reply, tool_trace: trace,
      recommendations, preview, order, clarification, cart_updated: false,
      extracted_intent: null, high_value_prompt: false,
    };
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  // Cancel latest order.
  if (/\bcancel\s+(my\s+)?order\b/i.test(lower)) {
    const orders = await listUserOrders(db, auth);
    const latest = orders[0];

    if (!latest) {
      state = 'ERROR_RECOVERY';
      reply = `I couldn't find an active order to cancel.`;
    } else {
      const result = await recordTool(
        trace,
        'cancel_order',
        'Requesting backend cancellation check',
        { order_id: latest.id },
        async () => {
          order = await cancelOrder(db, auth, latest.id, 'Requested via Genie chat');
          return `Order ${latest.id} cancelled`;
        }
      );

      if (result.ok && order) {
        state = 'ORDER_TRACKING';
        reply = `Order **${latest.id}** has been cancelled successfully.`;
      } else {
        state = 'ERROR_RECOVERY';
        reply = result.ok ? 'Cancellation is not allowed for this order.' : result.error instanceof Error ? result.error.message : 'Cancellation failed.';
      }
    }

    const turn: GenieTurnResult = {
      conversation_id: conversation.id, state, reply, tool_trace: trace,
      recommendations, preview, order, clarification, cart_updated: false,
      extracted_intent: null, high_value_prompt: false,
    };
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  // Clear cart.
  if (/\b(clear|empty)\s+(my\s+)?cart\b/i.test(lower)) {
    await recordTool(trace, 'view_cart', 'Clearing your shared cart', {}, async () => {
      await clearCart(db, auth);
      return 'Cart cleared';
    });

    context.pending_confirmation_id = null;
    context.pending_high_value = false;
    context.high_value_step_acked = false;
    state = 'COLLECTING_INTENT';
    reply = `I've cleared your cart. Ready whenever you want to start a fresh order!`;

    const turn: GenieTurnResult = {
      conversation_id: conversation.id, state, reply, tool_trace: trace,
      recommendations, preview, order, clarification, cart_updated: true,
      extracted_intent: null, high_value_prompt: false,
    };
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  // View cart.
  if (/^(show|view|what'?s\s+in)\s+(my\s+)?cart/i.test(lower)) {
    const cart = await viewCart(db, auth);
    trace.push({
      id: randomId('tr'),
      tool_name: 'view_cart',
      label: 'Loading your shared cart',
      status: 'completed',
      input_summary: {},
      result_summary: cart.items.length
        ? `${cart.item_count} item(s) · Total ${formatRupees(cart.pricing.total_paise)}`
        : 'Cart is empty',
      duration_ms: 0,
    });

    state = 'CART_REVIEW';
    reply = cart.items.length === 0
      ? `Your cart is currently empty. Ask me for something delicious — e.g. *"Spicy vegetarian dinner under ₹300"*.`
      : `You have **${cart.item_count} item(s)** from **${cart.restaurant?.name}**. Subtotal is ${formatRupees(cart.pricing.subtotal_paise)}, final payable total (with fees & GST) is **${formatRupees(cart.pricing.total_paise)}**. Would you like to preview and confirm the order?`;

    const turn: GenieTurnResult = {
      conversation_id: conversation.id, state, reply, tool_trace: trace,
      recommendations, preview, order, clarification, cart_updated: false,
      extracted_intent: null, high_value_prompt: false,
    };
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  const cartBefore = await viewCart(db, auth);

  // Quantity edits.
  const quantityMatch = lower.match(/\b(?:make\s+it|change\s+quantity\s+to|set\s+quantity\s+to|qty)\s*(\d|one|two|three|four|five|do|ek|teen)\b/i);
  if (quantityMatch && cartBefore.items.length > 0) {
    const quantity = NUMBER_WORDS[quantityMatch[1]] ?? Number(quantityMatch[1]);
    const item = cartBefore.items[cartBefore.items.length - 1];

    const edit = await recordTool(
      trace, 'add_to_cart', `Updating "${item.dish_name}" quantity to ${quantity}`,
      { dish_id: item.dish_id, quantity },
      async () => {
        const updated = await updateCartItemQuantity(db, auth, item.id, quantity);
        return `New total ${formatRupees(updated.pricing.total_paise)} (incl. fees & GST)`;
      }
    );

    if (edit.ok) {
      const updated = await viewCart(db, auth);
      context.pending_confirmation_id = null;
      context.high_value_step_acked = false;
      cartUpdated = true;
      state = 'CART_REVIEW';
      const budgetNote = updated.pricing.budget_paise !== null && !updated.pricing.within_budget
        ? `\n\n⚠️ Heads up: total **${formatRupees(updated.pricing.total_paise)}** is above your default budget of ${formatRupees(updated.pricing.budget_paise)}.`
        : '';
      const highValueNote = updated.pricing.total_paise > HIGH_VALUE_THRESHOLD_PAISE
        ? `\n\nℹ️ Since this order exceeds ₹2,000, I'll ask for an extra confirmation step before placing it.`
        : '';
      reply = `Updated **${item.dish_name}** to quantity **${quantity}**. Your updated total (including fees & GST) is **${formatRupees(updated.pricing.total_paise)}**. Any previous preview has been invalidated.${budgetNote}${highValueNote}\n\nSay **"preview order"** when you're ready to review!`;
    } else {
      state = 'ERROR_RECOVERY';
      reply = edit.error instanceof Error ? edit.error.message : 'Could not update quantity.';
    }

    const turn: GenieTurnResult = {
      conversation_id: conversation.id, state, reply, tool_trace: trace,
      recommendations, preview, order, clarification, cart_updated: cartUpdated,
      extracted_intent: null, high_value_prompt: false,
    };
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  // Remove a cart item.
  if (/\bremove\b/i.test(lower) && cartBefore.items.length > 0) {
    const matched = cartBefore.items.find((item) =>
      item.dish_name.toLowerCase().split(/\s+/).some((word) => word.length > 3 && lower.includes(word))
    ) ?? cartBefore.items[cartBefore.items.length - 1];

    await recordTool(trace, 'view_cart', `Removing "${matched.dish_name}"`, { dish_id: matched.dish_id }, async () => {
      await removeCartItem(db, auth, matched.id);
      return 'Item removed';
    });

    context.pending_confirmation_id = null;
    context.pending_high_value = false;
    cartUpdated = true;
    state = 'EDITING_CART';
    reply = `Removed **${matched.dish_name}** from your cart. Previous preview (if any) was invalidated.`;

    const turn: GenieTurnResult = {
      conversation_id: conversation.id, state, reply, tool_trace: trace,
      recommendations, preview, order, clarification, cart_updated: true,
      extracted_intent: null, high_value_prompt: false,
    };
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  // Repeat last order.
  if (/\brepeat\s+(my\s+)?last\s+order\b/i.test(lower)) {
    const pastOrders = await listUserOrders(db, auth);
    const last = pastOrders[0];

    if (!last) {
      state = 'COLLECTING_INTENT';
      reply = `You don't have a past order yet to repeat. Tell me what cuisine or spice level you'd like today!`;
    } else {
      let added = 0;
      const errors: string[] = [];

      await recordTool(trace, 'add_to_cart', `Re-adding items from ${last.id}`, { order_id: last.id }, async () => {
        await clearCart(db, auth);
        for (const item of last.items) {
          try {
            await addToCart(db, auth, { dish_id: item.dish_id, quantity: item.quantity });
            added++;
          } catch (error) {
            errors.push(error instanceof Error ? error.message : item.dish_name);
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

    const turn: GenieTurnResult = {
      conversation_id: conversation.id, state, reply, tool_trace: trace,
      recommendations, preview, order, clarification, cart_updated: cartUpdated,
      extracted_intent: null, high_value_prompt: false,
    };
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  // Drink and dessert pairings.
  if (/\b(add\s+a?\s*drink|goes\s+with\s+this|beverage|dessert|something\s+sweet)\b/i.test(lower) && cartBefore.restaurant) {
    const restaurantId = cartBefore.restaurant.id;
    let menuDishes: DishSearchResult[] = [];

    await recordTool(
      trace,
      'get_menu',
      `Checking pairings at ${cartBefore.restaurant.name}`,
      { restaurant_id: restaurantId },
      async () => {
        const menu = await getRestaurantMenu(db, auth, restaurantId);
        const wantDessert = /\bdessert|sweet\b/i.test(lower);
        menuDishes = menu.dishes.filter((dish) =>
          dish.eligible && (wantDessert ? dish.category === 'Desserts' : dish.category === 'Beverages')
        );
        return `Found ${menuDishes.length} compatible pairing(s)`;
      }
    );

    recommendations = menuDishes.slice(0, 4);
    state = 'PRESENTING_OPTIONS';
    reply = recommendations.length
      ? `Here are verified **${/\bdessert|sweet\b/i.test(lower) ? 'desserts' : 'drinks'}** from **${cartBefore.restaurant.name}** that match your profile:`
      : `I checked **${cartBefore.restaurant.name}**'s menu, and there aren't any eligible pairings in that category right now.`;

    const turn: GenieTurnResult = {
      conversation_id: conversation.id, state, reply, tool_trace: trace,
      recommendations, preview, order, clarification, cart_updated: false,
      extracted_intent: null, high_value_prompt: false,
    };
    await saveTurnMessages(db, conversation.id, input.message, turn, context);
    return turn;
  }

  // Select a previous recommendation and add it.
  const isAddRequest = /\b(add|choose|pick|select|i'?ll\s+take|go\s+with)\b/i.test(lower);
  if (isAddRequest && context.last_recommendations?.length) {
    const picked = context.last_recommendations.find((dish) =>
      dish.name.toLowerCase().split(/\s+/).some((word) => word.length > 3 && lower.includes(word))
    ) ??
      (/\b(first|1st|option\s*1)\b/i.test(lower) ? context.last_recommendations[0] : undefined) ??
      (/\b(second|2nd|option\s*2)\b/i.test(lower) ? context.last_recommendations[1] : undefined);

    if (picked) {
      const quantity = extractIntent(input.message, auth.profile).quantity ?? 1;
      const added = await recordTool(
        trace, 'add_to_cart', `Validating & adding "${picked.name}"`,
        { dish_id: picked.id, quantity },
        async () => {
          const updated = await addToCart(db, auth, { dish_id: picked.id, quantity });
          return `Added x${quantity} · Total ${formatRupees(updated.pricing.total_paise)}`;
        }
      );

      if (added.ok) {
        const updated = await viewCart(db, auth);
        cartUpdated = true;
        context.pending_confirmation_id = null;
        context.pending_high_value = false;
        state = 'CART_REVIEW';
        reply = `Added **${picked.name} × ${quantity}** to your shared cart! Final payable total (with delivery fee, platform fee & GST) is **${formatRupees(updated.pricing.total_paise)}**.\n\nWould you like to add a drink, adjust quantity, or **preview order**?`;
      } else {
        state = 'ERROR_RECOVERY';
        reply = `Blocked by safety policy: **${added.error instanceof Error ? added.error.message : 'Unable to add dish'}**`;
      }

      const turn: GenieTurnResult = {
        conversation_id: conversation.id, state, reply, tool_trace: trace,
        recommendations, preview, order, clarification, cart_updated: cartUpdated,
        extracted_intent: null, high_value_prompt: false,
      };
      await saveTurnMessages(db, conversation.id, input.message, turn, context);
      return turn;
    }
  }

  // Natural-language discovery.
  const followUp = /\b(actually|instead|also|less\s+spicy|under|below|no\s+|without)\b/i.test(lower);
  const intent = extractIntent(input.message, auth.profile, followUp ? context.last_intent : undefined);
  extractedIntent = intent;
  context.last_intent = intent;

  const searchResult = await searchRestaurants(db, auth, {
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

  trace.push({
    id: randomId('tr'),
    tool_name: 'search_restaurants',
    label: `Searching open restaurants in ${intent.city ?? auth.profile.city}`,
    status: 'completed',
    input_summary: {
      city: intent.city ?? auth.profile.city,
      diet: auth.profile.diet ?? intent.diet ?? 'any',
      allergens_excluded: intent.exclude_allergens,
      spice_level: intent.spice_level ?? 'any',
      max_total_paise: intent.max_total_paise ?? null,
      max_eta_minutes: intent.max_eta_minutes ?? null,
    },
    result_summary: `Matched ${searchResult.total_count} open restaurant(s)`,
    duration_ms: 0,
  });

  let blockedExplanation = '';
  if (intent.query) {
    const allMatches = await searchDishes(db, auth, {
      city: intent.city,
      query: intent.query,
      open_now: false,
      limit: 5,
    });

    const blocked = allMatches.filter((dish) => !dish.eligible);
    if (blocked.length > 0 && searchResult.restaurants.length === 0) {
      blockedExplanation = blocked.slice(0, 2)
        .map((dish) => `- **${dish.name}** (${dish.restaurant_name}): ${dish.rejection_reasons[0]}`)
        .join('\n');
    } else if (intent.max_total_paise && searchResult.restaurants.length === 0) {
      const overBudget = allMatches.filter(
        (dish) => dish.eligible && dish.estimated_total_paise > intent.max_total_paise!
      );
      if (overBudget.length > 0) {
        blockedExplanation = overBudget.slice(0, 2)
          .map((dish) => `- **${dish.name}** is ${formatRupees(dish.price_paise)} on the menu, but its **total payable (with fees & GST) is ${formatRupees(dish.estimated_total_paise)}**, which exceeds ${formatRupees(intent.max_total_paise!)}.`)
          .join('\n');
      }
    }
  }

  const collected: DishSearchResult[] = [];
  for (const restaurant of searchResult.restaurants) {
    collected.push(...restaurant.sample_dishes);
  }

  if (
    intent.max_total_paise &&
    cartBefore.items.length > 0 &&
    cartBefore.pricing.total_paise > intent.max_total_paise &&
    /\bactually|keep\s+it\b/i.test(lower)
  ) {
    recommendations = collected.slice(0, 4);
    state = 'EDITING_CART';
    reply = `Your current cart total (with fees & GST) is **${formatRupees(cartBefore.pricing.total_paise)}**, which exceeds your new budget of **${formatRupees(intent.max_total_paise)}**.\n\nHere are compliant alternatives whose **final payable total** fits under **${formatRupees(intent.max_total_paise)}** (I haven't removed anything from your cart yet):`;
  } else if (collected.length > 0) {
    recommendations = collected.slice(0, 5);
    context.last_recommendations = recommendations.map((dish) => ({
      id: dish.id,
      name: dish.name,
      restaurant_id: dish.restaurant_id,
      price_paise: dish.price_paise,
    }));

    state = 'PRESENTING_OPTIONS';
    const filters: string[] = [];
    if (auth.profile.diet || intent.diet) filters.push((intent.diet ?? auth.profile.diet)!.toUpperCase());
    if (intent.spice_level) filters.push(`${intent.spice_level} spice`);
    if (intent.max_total_paise) filters.push(`total ≤ ${formatRupees(intent.max_total_paise)} (incl. fees & GST)`);
    if (intent.max_eta_minutes) filters.push(`ETA ≤ ${intent.max_eta_minutes}m`);
    if (intent.exclude_allergens.length) filters.push(`no ${intent.exclude_allergens.join('/')}`);

    reply = `I found **${recommendations.length} verified option(s)** in **${intent.city ?? auth.profile.city}** matching ${filters.length ? `**${filters.join(' · ')}**` : 'your profile'}.\n\nPrices below show both menu price and **estimated payable total** (delivery fee + ₹6 platform fee + 5% GST). Tap **Add** on any dish to add it to your shared cart!`;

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

    const safeFallbacks = await searchRestaurants(db, auth, {
      city: intent.city,
      diet: intent.diet,
      exclude_allergens: intent.exclude_allergens,
      open_now: true,
    });

    recommendations = safeFallbacks.restaurants
      .flatMap((restaurant) => restaurant.sample_dishes)
      .slice(0, 3);

    if (recommendations.length) {
      reply += `\n\nSafe, verified alternatives available right now (some may exceed your earlier budget or spice filter):`;
    }
  }

  const turn: GenieTurnResult = {
    conversation_id: conversation.id,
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

  await saveTurnMessages(db, conversation.id, input.message, turn, context);
  return turn;
}
