# Twiggy Genie — Architecture

Twiggy Genie is a **modular monolith** built so that the web UI, the Genie AI agent, and external MCP assistants (Claude Desktop, Cursor, MCP Inspector) all operate on the **exact same authenticated user profile, catalogue, shared cart, domain policies, and transactional order records**.

## Logical Architecture

```text
Browser / Genie UI (React + Vite + Tailwind)
   │ HTTPS, Bearer session token
   ▼
Express API & BFF (server/src/app.ts)
   ├── REST Commerce Endpoints (/api/*) ─────────┐
   ├── Genie Agent Runtime (/api/genie/*) ───────┤
   ├── Order Simulator (background timer + SSE) ─┼──► Shared Domain Services
   └── Twiggy MCP Server (/mcp) ─────────────────┘     ├── auth-service.ts
         │ Streamable HTTP + Bearer token              ├── catalogue-service.ts
         ▼                                             ├── cart-service.ts
   External MCP Clients                                └── order-service.ts
   (MCP Inspector / Claude Desktop / Cursor)                 │
                                                             ▼
                                                  Pure Policy Engine (server/src/policies/)
                                                  ├── diet-allergen-policy.ts
                                                  ├── budget-eta-policy.ts
                                                  └── sanitization-and-lifecycle.ts
                                                             │
                                                             ▼
                                                  SQLite (local zero-config via node:sqlite)
                                                  & PostgreSQL schema (server/db/schema.postgres.sql)
```

## Key Design Decisions

1. **Zero-Config Local Persistence + Production Postgres Schema**
   - Uses Node 22's built-in `node:sqlite` (`DatabaseSync`) with WAL mode, foreign keys (`PRAGMA foreign_keys = ON`), unique constraints, and `BEGIN IMMEDIATE` transactions for zero-setup local runs on Windows/macOS/Linux.
   - `server/db/schema.postgres.sql` provides the exact PostgreSQL production schema (Neon/Supabase compatible).

2. **Single Source of Truth for Safety**
   - Diet, allergen, availability, open-store, ETA, budget, confirmation, and cancellation rules live strictly in pure domain functions and SQL transactions — never only in prompts.
   - Unknown allergen metadata (`allergen_data_status === 'unknown'`) and `may_contain` matches are conservatively blocked when the user has declared allergens.
   - Jain suitability is never inferred from vegetarian status; `is_jain_friendly` must be explicitly `true`.

3. **Monetary & Confirmation Integrity**
   - All money values are integer **paise** to prevent floating-point drift.
   - Budget comparisons apply to the **final payable total** (subtotal + distance-aware delivery fee + ₹6 platform fee + 5% GST).
   - `preview_order` creates an opaque random `confirmation_id` bound to `user_id + cart_id + cart_version + cart_hash + address_id + total_paise` with a 10-minute expiry.
   - Any cart or profile update bumps the cart version and expires pending confirmations.
   - Orders above **₹2,000** (`200000` paise) require an additional explicit confirmation flag (`high_value_confirmed: true`).
   - `place_order` consumes `confirmation_id` atomically inside a SQL transaction and supports `idempotency_key`.

4. **Prompt Injection Resistance**
   - Restaurant and dish descriptions are marked untrusted in typed tool payloads and sanitized before rendering.
   - Injection signals are flagged for UI transparency (`untrusted_content_flagged`).
   - Even if an agent were coaxed by malicious catalogue text, backend policies block allergen conflicts, closed stores, unverified items, and missing confirmations.

5. **Order Lifecycle Simulator**
   - Clearly labelled as `SIMULATED LIFECYCLE` in API responses and UI.
   - Valid transitions: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
   - Cancellation is enforced server-side and permitted only in `PLACED` or `ACCEPTED`.
   - Live status updates stream to the Orders page over SSE (`/api/orders/:id/events`).

6. **MCP Transport Choice**
   - Uses official `@modelcontextprotocol/sdk` `StreamableHTTPServerTransport` in stateless mode at `POST /mcp`.
   - Every request resolves `Authorization: Bearer <token>` into one isolated `AuthContext`. No tool accepts a `user_id` argument.
