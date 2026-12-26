# Twiggy Genie

**Twiggy Genie** is an AI-native food-commerce platform where normal browsing, the **Genie AI workspace**, and any external **MCP-capable assistant** share the exact same authenticated user profile, catalogue, cart, strict backend safety guardrails, and transactional order lifecycle.

> **Product principle:** AI is the fastest way to express intent; the food-delivery UI is the fastest way to browse. Safety and confirmation rules are enforced strictly in backend code — never only in prompts.

## Features

- **Food Discovery (`/` & `/restaurants`)**: Warm modern Indian food brand UI (`#F05A28` brand accent + `#6C55C7` Genie AI accent), server-backed search across 6 cities (Hyderabad, Bengaluru, Mumbai, Delhi, Chennai, Pune), cuisine chips, quick filters, distance-aware ETA breakdown, and open/closed status enforcement.
- **Restaurant Detail & Menu (`/restaurants/:id`)**: Data-driven category tabs, in-menu search, structured `VEG` / `NON-VEG` / `EGG` / `JAIN` badges (Jain only when explicitly verified), `SPICE: MILD/MEDIUM/HOT`, allergen notices (`CONTAINS`, `MAY CONTAIN`, `ALLERGEN INFO UNAVAILABLE`), dish details drawer, and disabled ordering for closed restaurants or unavailable dishes.
- **Genie AI Workspace (`/genie`)**: Three-column desktop workspace (conversation rail, streaming center chat with **expandable tool-call trace**, inline recommendation cards, clarification chips, live synced right cart panel; mobile cart bottom sheet). Supports multi-turn edits (`"Make it two"`, `"Add the first one"`, `"Add a drink"`), Hinglish intent parsing, and strict preview-before-place confirmation.
- **Mandatory Trust Boundary**: Every cart mutation bumps `version` and invalidates old previews. `preview_order` creates an expiring one-time `confirmation_id` bound to user + cart snapshot + address + total. Orders above **₹2,000** require an additional explicit high-value confirmation step. `place_order` executes atomically with `idempotency_key` deduplication.
- **Authenticated Streamable HTTP MCP Server (`/mcp`)**: Exposes exactly 8 typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) with strict per-request Bearer authentication and zero `user_id` spoofing.
- **Simulated Order Tracking (`/orders`)**: Live SSE updates (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) with recorded timestamps, clearly labelled as simulated, plus backend-enforced cancellation (`PLACED` / `ACCEPTED` only).
- **Profile & Guardrails (`/profile`)**: Edit diet, allergen exclusions, default payable budget, and multiple saved delivery addresses. Saving immediately revalidates your cart and invalidates stale previews.

## Quick Start

### Prerequisites
- Node.js `>= 22.0.0` (uses built-in `node:sqlite` for zero-config local persistence; PostgreSQL schema provided in [`server/db/schema.postgres.sql`](server/db/schema.postgres.sql))

### 1. Install & configure
```bash
npm install
cp .env.example .env
```

### 2. Seed the dataset
```bash
npm run seed
```
This loads 18 restaurants and 40+ structured dishes across all 6 supported cities (including explicit Jain flags, allergen `verified` / `may_contain` / `unknown` records, closed restaurant, unavailable dish, high-value >₹2,000 platter, budget-trap dish, and prompt-injection fixture) plus a demo account:
- **Email:** `demo@twiggygenie.app`
- **Password:** `twiggy1234` (Vegetarian, no peanuts, Hyderabad)

> **External Dataset Importer:** No hackathon ZIP was present in this workspace during scaffolding, so a realistic 6-city curated seed dataset is included (`twiggy-genie-curated-seed-v1`). When you have the official JSON files, run:
> ```bash
> npm run import:dataset -- --restaurants path/to/restaurants.json --dishes path/to/dishes.json
> ```
> Unknown allergen and Jain values are preserved explicitly as `unknown` / `null`.

### 3. Run API + MCP server and Web UI
```bash
npm run dev:all
```
- Web UI: `http://localhost:5173`
- API + MCP Server: `http://127.0.0.1:4000`
- Streamable HTTP MCP Endpoint: `http://127.0.0.1:4000/mcp`
- Health check: `http://127.0.0.1:4000/api/health`

## Evaluation Token Endpoint

Gated by `ALLOW_EVAL_TOKEN=true` (enabled in dev/test; set to `false` in production):

```bash
curl -X POST http://127.0.0.1:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Hyderabad","budget":500}'
```

Response:
```json
{ "token": "<opaque-bearer-token>" }
```

Raw tokens are never logged and are stored SHA-256 hashed in `auth_tokens`.

## MCP Client Configuration

Example configuration for Claude Desktop, Cursor, or MCP Inspector (never commit a real token):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://127.0.0.1:4000/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_EVAL_OR_SESSION_TOKEN>"
      }
    }
  }
}
```

### Exposed MCP Tools (8 exact)
| Tool | Purpose |
| --- | --- |
| `search_restaurants` | Backend-filtered search enforcing user diet, allergens, ETA, and payable-total budget |
| `get_menu` | Structured menu with prices (paise), diet/Jain/spice flags, allergen status, eligibility |
| `add_to_cart` | Strict policy-gated add to the authenticated user's shared cart |
| `view_cart` | Server-calculated subtotal, delivery fee, platform fee, 5% GST, total, and version |
| `preview_order` | Generates expiring one-time `confirmation_id` bound to cart snapshot |
| `place_order` | Atomic transactional order creation (supports `idempotency_key` & >₹2,000 gate) |
| `track_order` | Returns status & recorded history for user-owned orders only |
| `cancel_order` | Enforces backend cancellation rule (`PLACED` / `ACCEPTED` only) |

## Verification & Actual Evaluation Results

Run tests, 28-intent evals, and full production build:
```bash
npm test
npm run eval
npm run build
```

Latest measured run (`server/eval-results/latest.json`):
- **Executed:** 2026-12-26 (Node `v22.18.0`, SQLite in-memory, `twiggy-genie-curated-seed-v1`, local deterministic intent+tool runtime)
- **Unit & MCP Integration Tests:** 18 / 18 passed (`policies.test.ts` 12/12 + `integration-mcp.test.ts` 6/6)
- **Evaluation Intents Run:** 28 / 28 passed (**100% task success rate**)
- **Constraint / Allergen / Diet / Budget Violations:** **0**
- **Invalid/Expired Confirmations Blocked:** 3
- **Duplicate Order Attempts Blocked:** 2
- **Average Tool Calls / Task:** 1.79
- **Latency:** avg **6.91 ms**, p95 **19.56 ms**
- **Estimated Model Cost:** $0 (deterministic local runtime; optional OpenAI provider configured via `.env`)

## Documentation & Files
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — system architecture and trust boundaries
- [`server/openapi.yaml`](server/openapi.yaml) — OpenAPI 3.1 contract
- [`server/db/schema.postgres.sql`](server/db/schema.postgres.sql) — PostgreSQL production schema
- [`.env.example`](.env.example) — environment variable template
- [`server/src/evals/runner.ts`](server/src/evals/runner.ts) — 28-intent evaluation suite

## Known Limitations & Next Steps
- Local dev uses built-in `node:sqlite`; swap to PostgreSQL via `server/db/schema.postgres.sql` for multi-instance cloud hosting.
- Image fallback copy is used for `noodles.jpg` because the image generation quota was reached after generating 6 custom food photographs (`biryani`, `paneer`, `dosa`, `healthy`, `pizza`, `dessert`).
- Voice input/output and group orders are left as future enhancements after core reliability.
