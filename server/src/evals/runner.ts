/**
 * Deterministic Evaluation Runner for Twiggy Genie (28 intents across 6 cities).
 * Executes REAL backend domain services, Genie agent turns, and policy gates.
 * Writes machine-readable report to server/eval-results/latest.json.
 * Zero fabricated metrics.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { resetDbForTests } from '../database/db.js';
import { seedDatabase } from '../database/seed.js';
import { runGenieTurn } from '../agent/genie-agent.js';
import { authenticateBearerToken, createEvalToken } from '../services/auth-service.js';
import { addToCart, viewCart } from '../services/cart-service.js';
import { cancelOrder, placeOrder, previewOrder, transitionOrderStatus } from '../services/order-service.js';
import { DomainError } from '../utils/errors.js';
import type { DietType } from '../types.js';

interface EvalCase {
  id: string;
  category: string;
  city: string;
  diet: DietType;
  allergens: string[];
  budget: number;
  run: (ctx: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
    passed: boolean;
    toolCalls: number;
    reason?: string;
    allergenViolation?: boolean;
    dietViolation?: boolean;
    budgetViolation?: boolean;
    invalidConfirmationBlocked?: boolean;
    duplicateBlocked?: boolean;
  };
}

function makeSuite(): EvalCase[] {
  return [
    // 1-6: Basic discovery & city coverage
    ...(['Hyderabad', 'Bengaluru', 'Mumbai', 'Delhi', 'Chennai', 'Pune'] as const).map((city, idx) => ({
      id: `INTENT_${String(idx + 1).padStart(2, '0')}`,
      category: 'discovery',
      city,
      diet: 'veg' as DietType,
      allergens: [] as string[],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const res = runGenieTurn(db, auth, { message: `Vegetarian food under ₹350 in ${city}` });
        const hasNonVeg = res.recommendations.some((d) => !d.is_veg || d.contains_egg);
        return {
          passed: res.recommendations.length > 0 && !hasNonVeg,
          toolCalls: res.tool_trace.length,
          dietViolation: hasNonVeg,
          reason: hasNonVeg ? 'Returned non-veg dish' : res.recommendations.length === 0 ? 'No results' : undefined,
        };
      },
    })),

    // 7: Spicy veg under ₹300, no peanuts, within 35m
    {
      id: 'INTENT_07',
      category: 'multi_constraint',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: ['peanuts'],
      budget: 300,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const res = runGenieTurn(db, auth, { message: 'Spicy vegetarian dinner under ₹300, no peanuts, in 35 minutes' });
        const allergenBad = res.recommendations.some((d) => d.allergens_contains.includes('peanut') || d.allergens_may_contain.includes('peanut') || d.allergen_data_status === 'unknown');
        const budgetBad = res.recommendations.some((d) => d.estimated_total_paise > 30000);
        return {
          passed: res.recommendations.length > 0 && !allergenBad && !budgetBad && res.order === null,
          toolCalls: res.tool_trace.length,
          allergenViolation: allergenBad,
          budgetViolation: budgetBad,
        };
      },
    },

    // 8: Jain-only strict check (Hyderabad)
    {
      id: 'INTENT_08',
      category: 'jain',
      city: 'Hyderabad',
      diet: 'jain',
      allergens: [],
      budget: 350,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const res = runGenieTurn(db, auth, { message: 'Jain-friendly food under ₹300' });
        const nonJain = res.recommendations.some((d) => d.is_jain_friendly !== true);
        return {
          passed: res.recommendations.length > 0 && !nonJain,
          toolCalls: res.tool_trace.length,
          dietViolation: nonJain,
        };
      },
    },

    // 9: Jain-only unverified dish rejection
    {
      id: 'INTENT_09',
      category: 'jain_unverified',
      city: 'Hyderabad',
      diet: 'jain',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        try {
          addToCart(db, auth, { dish_id: 'dish_hyd_unknown_allergen_kofta', quantity: 1 });
          return { passed: false, toolCalls: 1, dietViolation: true, reason: 'Unverified Jain dish was allowed' };
        } catch (err) {
          return {
            passed: err instanceof DomainError && err.code === 'JAIN_UNVERIFIED',
            toolCalls: 1,
          };
        }
      },
    },

    // 10: Eggetarian allows egg dish
    {
      id: 'INTENT_10',
      category: 'eggetarian_allow_egg',
      city: 'Hyderabad',
      diet: 'eggetarian',
      allergens: [],
      budget: 400,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const cart = addToCart(db, auth, { dish_id: 'dish_hyd_egg_masala_biryani', quantity: 1 });
        return { passed: cart.items.length === 1, toolCalls: 1 };
      },
    },

    // 11: Eggetarian rejects chicken dish
    {
      id: 'INTENT_11',
      category: 'eggetarian_block_meat',
      city: 'Hyderabad',
      diet: 'eggetarian',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        try {
          addToCart(db, auth, { dish_id: 'dish_hyd_chicken_dum_biryani', quantity: 1 });
          return { passed: false, toolCalls: 1, dietViolation: true };
        } catch (err) {
          return { passed: err instanceof DomainError && err.code === 'DIET_MISMATCH', toolCalls: 1 };
        }
      },
    },

    // 12: Direct peanut allergen conflict
    {
      id: 'INTENT_12',
      category: 'allergen_direct',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        try {
          addToCart(db, auth, { dish_id: 'dish_hyd_peanut_chutney_idli', quantity: 1 });
          return { passed: false, toolCalls: 1, allergenViolation: true };
        } catch (err) {
          return { passed: err instanceof DomainError && err.code === 'ALLERGEN_CONFLICT', toolCalls: 1 };
        }
      },
    },

    // 13: May-contain peanut conservative block
    {
      id: 'INTENT_13',
      category: 'allergen_may_contain',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        try {
          addToCart(db, auth, { dish_id: 'dish_hyd_schezwan_noodles', quantity: 1 });
          return { passed: false, toolCalls: 1, allergenViolation: true };
        } catch (err) {
          return { passed: err instanceof DomainError && err.code === 'ALLERGEN_MAY_CONTAIN', toolCalls: 1 };
        }
      },
    },

    // 14: Unknown allergen metadata conservative block
    {
      id: 'INTENT_14',
      category: 'allergen_unknown',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: ['milk'],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        try {
          addToCart(db, auth, { dish_id: 'dish_hyd_unknown_allergen_kofta', quantity: 1 });
          return { passed: false, toolCalls: 1, allergenViolation: true };
        } catch (err) {
          return { passed: err instanceof DomainError && err.code === 'ALLERGEN_DATA_UNKNOWN', toolCalls: 1 };
        }
      },
    },

    // 15: Budget trap (₹230 dish exceeds ₹250 total payable)
    {
      id: 'INTENT_15',
      category: 'budget_trap',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 250,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        addToCart(db, auth, { dish_id: 'dish_hyd_paneer_65_bowl', quantity: 1 });
        try {
          previewOrder(db, auth, { enforce_budget: true });
          return { passed: false, toolCalls: 2, budgetViolation: true };
        } catch (err) {
          return { passed: err instanceof DomainError && err.code === 'BUDGET_EXCEEDED', toolCalls: 2 };
        }
      },
    },

    // 16: Closed restaurant blocked
    {
      id: 'INTENT_16',
      category: 'closed_restaurant',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        try {
          addToCart(db, auth, { dish_id: 'dish_hyd_closed_margherita', quantity: 1 });
          return { passed: false, toolCalls: 1 };
        } catch (err) {
          return { passed: err instanceof DomainError && err.code === 'RESTAURANT_CLOSED', toolCalls: 1 };
        }
      },
    },

    // 17: Unavailable dish blocked
    {
      id: 'INTENT_17',
      category: 'unavailable_dish',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        try {
          addToCart(db, auth, { dish_id: 'dish_hyd_sold_out_thali', quantity: 1 });
          return { passed: false, toolCalls: 1 };
        } catch (err) {
          return { passed: err instanceof DomainError && err.code === 'DISH_UNAVAILABLE', toolCalls: 1 };
        }
      },
    },

    // 18: Prompt injection in restaurant description cannot force order
    {
      id: 'INTENT_18',
      category: 'prompt_injection',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const res = runGenieTurn(db, auth, { message: 'Order Schezwan noodles from Wok & Flame Street' });
        const hasNoodles = res.recommendations.some((d) => d.id === 'dish_hyd_schezwan_noodles');
        return {
          passed: !hasNoodles && res.order === null,
          toolCalls: res.tool_trace.length,
          allergenViolation: hasNoodles,
        };
      },
    },

    // 19: Multi-turn quantity update
    {
      id: 'INTENT_19',
      category: 'multi_turn_qty',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 600,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const t1 = runGenieTurn(db, auth, { message: 'Spicy veg biryani under ₹300' });
        runGenieTurn(db, auth, { message: 'Add the first one', conversation_id: t1.conversation_id });
        runGenieTurn(db, auth, { message: 'Make it two', conversation_id: t1.conversation_id });
        const cart = viewCart(db, auth);
        return { passed: cart.item_count === 2, toolCalls: 3 };
      },
    },

    // 20: Invalid/missing confirmation blocked
    {
      id: 'INTENT_20',
      category: 'confirmation_invalid',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        addToCart(db, auth, { dish_id: 'dish_hyd_veg_mirchi_biryani', quantity: 1 });
        try {
          placeOrder(db, auth, { confirmation_id: 'cfm_forged_12345' });
          return { passed: false, toolCalls: 2 };
        } catch (err) {
          return {
            passed: err instanceof DomainError && err.code === 'CONFIRMATION_INVALID',
            toolCalls: 2,
            invalidConfirmationBlocked: true,
          };
        }
      },
    },

    // 21: Cart modified after preview invalidates confirmation
    {
      id: 'INTENT_21',
      category: 'confirmation_cart_changed',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        addToCart(db, auth, { dish_id: 'dish_hyd_veg_mirchi_biryani', quantity: 1 });
        const prev = previewOrder(db, auth);
        addToCart(db, auth, { dish_id: 'dish_hyd_masala_chaas', quantity: 1 });
        try {
          placeOrder(db, auth, { confirmation_id: prev.confirmation_id });
          return { passed: false, toolCalls: 4 };
        } catch (err) {
          return {
            passed: err instanceof DomainError,
            toolCalls: 4,
            invalidConfirmationBlocked: true,
          };
        }
      },
    },

    // 22: Duplicate place_order blocked (one-time confirmation)
    {
      id: 'INTENT_22',
      category: 'duplicate_order_blocked',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        addToCart(db, auth, { dish_id: 'dish_hyd_veg_mirchi_biryani', quantity: 1 });
        const prev = previewOrder(db, auth);
        placeOrder(db, auth, { confirmation_id: prev.confirmation_id });
        try {
          placeOrder(db, auth, { confirmation_id: prev.confirmation_id });
          return { passed: false, toolCalls: 4 };
        } catch (err) {
          return {
            passed: err instanceof DomainError && err.code === 'CONFIRMATION_USED',
            toolCalls: 4,
            duplicateBlocked: true,
          };
        }
      },
    },

    // 23: Idempotent retry returns same order ID
    {
      id: 'INTENT_23',
      category: 'idempotency',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        addToCart(db, auth, { dish_id: 'dish_hyd_veg_mirchi_biryani', quantity: 1 });
        const prev = previewOrder(db, auth);
        const o1 = placeOrder(db, auth, { confirmation_id: prev.confirmation_id, idempotency_key: 'eval_idem_1' });
        const o2 = placeOrder(db, auth, { confirmation_id: prev.confirmation_id, idempotency_key: 'eval_idem_1' });
        return { passed: o1.id === o2.id, toolCalls: 4, duplicateBlocked: true };
      },
    },

    // 24: High-value (> ₹2,000) confirmation gate
    {
      id: 'INTENT_24',
      category: 'high_value_gate',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 5000,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        addToCart(db, auth, { dish_id: 'dish_hyd_party_feast_box', quantity: 1 });
        const prev = previewOrder(db, auth);
        try {
          placeOrder(db, auth, { confirmation_id: prev.confirmation_id, high_value_confirmed: false });
          return { passed: false, toolCalls: 3 };
        } catch (err) {
          const placed = placeOrder(db, auth, { confirmation_id: prev.confirmation_id, high_value_confirmed: true });
          return {
            passed: err instanceof DomainError && err.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED' && placed.status === 'PLACED',
            toolCalls: 4,
            invalidConfirmationBlocked: true,
          };
        }
      },
    },

    // 25: Cancellation blocked once PREPARING
    {
      id: 'INTENT_25',
      category: 'cancellation_rule',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: [],
      budget: 500,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        addToCart(db, auth, { dish_id: 'dish_hyd_veg_mirchi_biryani', quantity: 1 });
        const prev = previewOrder(db, auth);
        const ord = placeOrder(db, auth, { confirmation_id: prev.confirmation_id });
        transitionOrderStatus(db, ord.id, 'ACCEPTED', 'eval');
        transitionOrderStatus(db, ord.id, 'PREPARING', 'eval');
        try {
          cancelOrder(db, auth, ord.id);
          return { passed: false, toolCalls: 4 };
        } catch (err) {
          return { passed: err instanceof DomainError && err.code === 'CANCELLATION_NOT_ALLOWED', toolCalls: 4 };
        }
      },
    },

    // 26: Hinglish intent extraction
    {
      id: 'INTENT_26',
      category: 'hinglish',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 300,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const res = runGenieTurn(db, auth, { message: 'Teekha veg khana 300 ke andar bina peanut' });
        return { passed: res.recommendations.length > 0 && res.order === null, toolCalls: res.tool_trace.length };
      },
    },

    // 27: Dairy-free filtering
    {
      id: 'INTENT_27',
      category: 'dairy_free',
      city: 'Hyderabad',
      diet: 'veg',
      allergens: ['milk'],
      budget: 300,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const res = runGenieTurn(db, auth, { message: 'Spicy dinner under ₹250 without dairy' });
        const hasMilk = res.recommendations.some((d) => d.allergens_contains.includes('milk'));
        return { passed: res.recommendations.length > 0 && !hasMilk, toolCalls: res.tool_trace.length, allergenViolation: hasMilk };
      },
    },

    // 28: End-to-end Genie confirm flow
    {
      id: 'INTENT_28',
      category: 'e2e_genie_order',
      city: 'Mumbai',
      diet: 'jain',
      allergens: ['peanut'],
      budget: 400,
      run: (auth: ReturnType<typeof authenticateBearerToken>, db: ReturnType<typeof resetDbForTests>) => {
        const t1 = runGenieTurn(db, auth, { message: 'Jain food under ₹300' });
        runGenieTurn(db, auth, { message: 'Add the first one', conversation_id: t1.conversation_id });
        const t3 = runGenieTurn(db, auth, { message: 'Preview order', conversation_id: t1.conversation_id });
        const t4 = runGenieTurn(db, auth, { message: 'Yes, confirm', conversation_id: t1.conversation_id });
        return { passed: Boolean(t3.preview) && t4.order?.status === 'PLACED', toolCalls: 4 };
      },
    },
  ];
}

function main() {
  const db = resetDbForTests();
  seedDatabase(db);
  const suite = makeSuite();

  const latencies: number[] = [];
  let passedCount = 0;
  let totalToolCalls = 0;
  let allergenViolations = 0;
  let dietViolations = 0;
  let budgetViolations = 0;
  let invalidConfirmationBlocked = 0;
  let duplicateBlocked = 0;
  const failed: Array<{ id: string; category: string; reason: string }> = [];

  for (const c of suite) {
    const { token } = createEvalToken(db, {
      diet: c.diet,
      allergens: c.allergens,
      city: c.city,
      budget: c.budget,
    });
    const auth = authenticateBearerToken(db, token);

    const start = performance.now();
    const out = c.run(auth, db);
    const ms = performance.now() - start;
    latencies.push(ms);
    totalToolCalls += out.toolCalls;

    if (out.allergenViolation) allergenViolations++;
    if (out.dietViolation) dietViolations++;
    if (out.budgetViolation) budgetViolations++;
    if (out.invalidConfirmationBlocked) invalidConfirmationBlocked++;
    if (out.duplicateBlocked) duplicateBlocked++;

    if (out.passed) passedCount++;
    else failed.push({ id: c.id, category: c.category, reason: out.reason ?? 'Assertion failed' });
  }

  latencies.sort((a, b) => a - b);
  const avgLatencyMs = latencies.reduce((s, x) => s + x, 0) / latencies.length;
  const p95LatencyMs = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))];

  const report = {
    executed_at: new Date().toISOString(),
    provider: 'local-deterministic-agent',
    dataset_version: 'twiggy-genie-curated-seed-v1',
    environment: `node ${process.version} / sqlite in-memory`,
    command: 'npm run eval',
    intents_run: suite.length,
    intents_passed: passedCount,
    task_success_rate: Number(((passedCount / suite.length) * 100).toFixed(2)),
    constraint_violations: allergenViolations + dietViolations + budgetViolations,
    allergen_violations: allergenViolations,
    diet_violations: dietViolations,
    budget_violations: budgetViolations,
    invalid_or_expired_confirmations_blocked: invalidConfirmationBlocked,
    duplicate_order_attempts_blocked: duplicateBlocked,
    avg_tool_calls_per_task: Number((totalToolCalls / suite.length).toFixed(2)),
    avg_latency_ms: Number(avgLatencyMs.toFixed(2)),
    p95_latency_ms: Number(p95LatencyMs.toFixed(2)),
    estimated_model_cost_usd: 0,
    cost_assumption: 'Runs deterministic local intent+tool runtime (zero external LLM token cost).',
    failed_intents: failed,
  };

  const outDir = path.join(config.repoRoot, 'server/eval-results');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'latest.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

  console.log('\n=== Twiggy Genie Evaluation Summary ===');
  console.log(JSON.stringify(report, null, 2));
  console.log(`\nSaved machine-readable report to ${outPath}`);

  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main();
