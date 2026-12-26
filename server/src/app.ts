import type { DatabaseSync } from 'node:sqlite';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';
import { SUPPORTED_CITIES, config } from './config.js';
import {
  getConversationWithMessages,
  listConversations,
  runGenieTurn,
} from './agent/genie-agent.js';
import { handleMcpHttpRequest } from './mcp/mcp-server.js';
import {
  addAddress,
  authenticateBearerToken,
  createEvalToken,
  loginUser,
  revokeToken,
  signupUser,
  updateProfile,
} from './services/auth-service.js';
import {
  addToCart,
  clearCart,
  removeCartItem,
  updateCartItemQuantity,
  viewCart,
} from './services/cart-service.js';
import {
  getRestaurantById,
  getRestaurantMenu,
  searchDishes,
  searchRestaurants,
} from './services/catalogue-service.js';
import {
  cancelOrder,
  getOrderById,
  listUserOrders,
  orderEvents,
  placeOrder,
  previewOrder,
} from './services/order-service.js';
import type { AuthContext, DietType, SpiceLevel } from './types.js';
import { DomainError } from './utils/errors.js';

interface AuthedRequest extends Request {
  auth?: AuthContext;
  rawToken?: string;
}

function paramId(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : (value ?? '');
}

function extractBearer(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return undefined;
}

export function createApp(db: DatabaseSync) {
  const app = express();
  app.use(
    cors({
      origin: [config.webOrigin, 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4000'],
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const requireAuth = (req: AuthedRequest, _res: Response, next: NextFunction) => {
    try {
      const token = extractBearer(req);
      req.rawToken = token;
      req.auth = authenticateBearerToken(db, token);
      next();
    } catch (err) {
      next(err);
    }
  };

  const optionalAuth = (req: AuthedRequest, _res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (token) {
      try {
        req.rawToken = token;
        req.auth = authenticateBearerToken(db, token);
      } catch {
        // leave unauthenticated for public catalogue browsing
      }
    }
    next();
  };

  // ── Health & Metadata ───────────────────────────────────────
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'twiggy-genie-api',
      mcp_endpoint: '/mcp',
      supported_cities: SUPPORTED_CITIES,
      simulator_enabled: config.simulatorEnabled,
      eval_token_enabled: config.allowEvalToken,
      genie_provider: config.genieProvider,
    });
  });

  // ── Streamable HTTP MCP Endpoint ────────────────────────────
  app.post('/mcp', (req, res) => {
    void handleMcpHttpRequest(db, req, res);
  });
  app.get('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed. Use POST /mcp with Authorization: Bearer <token>.' },
      id: null,
    });
  });

  // ── Evaluation Token Endpoint (required contract) ───────────
  const evalTokenSchema = z.object({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    allergens: z.array(z.string()).default([]),
    city: z.string().min(2),
    budget: z.number().int().positive().max(100000),
  });

  app.post('/api/eval/token', (req, res, next) => {
    try {
      const parsed = evalTokenSchema.parse(req.body);
      const { token } = createEvalToken(db, parsed);
      // NEVER log the raw token!
      res.status(201).json({ token });
    } catch (err) {
      next(err);
    }
  });

  // ── Auth Routes ─────────────────────────────────────────────
  const signupSchema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    phone: z.string().optional(),
    password: z.string().min(6).max(120),
    city: z.string().min(2),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).nullable(),
    allergens: z.array(z.string()).default([]),
    defaultBudgetRupees: z.number().positive().max(100000).optional(),
    address: z
      .object({
        label: z.string().optional(),
        line1: z.string().min(3),
        area: z.string().min(2),
        pincode: z.string().min(4).max(10),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
      })
      .optional(),
  });

  app.post('/api/auth/signup', (req, res, next) => {
    try {
      const parsed = signupSchema.parse(req.body);
      const result = signupUser(db, parsed);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', (req, res, next) => {
    try {
      const parsed = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
      const result = loginUser(db, parsed.email, parsed.password);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.rawToken) revokeToken(db, req.rawToken);
    res.json({ ok: true });
  });

  app.get('/api/me', requireAuth, (req: AuthedRequest, res) => {
    res.json(req.auth);
  });

  const updateProfileSchema = z.object({
    name: z.string().min(2).max(80).optional(),
    city: z.string().min(2).optional(),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).nullable().optional(),
    allergens: z.array(z.string()).optional(),
    default_budget_paise: z.number().int().positive().max(2000000).optional(),
  });

  app.patch('/api/me/profile', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = updateProfileSchema.parse(req.body);
      const updated = updateProfile(db, req.auth!.user.id, parsed);
      res.json({ auth: updated, cart: viewCart(db, updated) });
    } catch (err) {
      next(err);
    }
  });

  const addressSchema = z.object({
    label: z.string().min(1).max(40),
    line1: z.string().min(3).max(200),
    area: z.string().min(2).max(100),
    city: z.string().min(2),
    pincode: z.string().min(4).max(10),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
    is_default: z.boolean().optional(),
  });

  app.post('/api/me/addresses', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = addressSchema.parse(req.body);
      const address = addAddress(db, req.auth!.user.id, parsed);
      res.status(201).json({ address });
    } catch (err) {
      next(err);
    }
  });

  // ── Catalogue Routes (server-backed filtering & ETA) ────────
  app.get('/api/restaurants', optionalAuth, (req: AuthedRequest, res, next) => {
    try {
      const q = req.query;
      const excludeAllergens =
        typeof q.exclude_allergens === 'string' && q.exclude_allergens.trim().length > 0
          ? q.exclude_allergens.split(',').map((s) => s.trim())
          : undefined;

      const result = searchRestaurants(db, req.auth ?? null, {
        query: typeof q.query === 'string' ? q.query : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        diet: typeof q.diet === 'string' && ['veg', 'jain', 'eggetarian', 'nonveg'].includes(q.diet)
          ? (q.diet as DietType)
          : undefined,
        spice_level: typeof q.spice_level === 'string' && ['mild', 'medium', 'hot'].includes(q.spice_level)
          ? (q.spice_level as SpiceLevel)
          : undefined,
        max_price_paise: q.max_price_paise ? Number(q.max_price_paise) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        open_now: q.open_now === 'true',
        exclude_allergens: excludeAllergens,
        sort:
          typeof q.sort === 'string' && ['rating', 'eta', 'price_low', 'name'].includes(q.sort)
            ? (q.sort as 'rating' | 'eta' | 'price_low' | 'name')
            : undefined,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/restaurants/:id', optionalAuth, (req: AuthedRequest, res, next) => {
    try {
      res.json(getRestaurantById(db, paramId(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/restaurants/:id/menu', optionalAuth, (req: AuthedRequest, res, next) => {
    try {
      const result = getRestaurantMenu(db, req.auth ?? null, paramId(req.params.id), {
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/dishes', optionalAuth, (req: AuthedRequest, res, next) => {
    try {
      const q = req.query;
      const dishes = searchDishes(db, req.auth ?? null, {
        query: typeof q.query === 'string' ? q.query : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        diet: typeof q.diet === 'string' && ['veg', 'jain', 'eggetarian', 'nonveg'].includes(q.diet)
          ? (q.diet as DietType)
          : undefined,
        spice_level: typeof q.spice_level === 'string' && ['mild', 'medium', 'hot'].includes(q.spice_level)
          ? (q.spice_level as SpiceLevel)
          : undefined,
        max_total_paise: q.max_total_paise ? Number(q.max_total_paise) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        popular_only: q.popular === 'true',
        open_now: q.open_now === 'true',
        limit: q.limit ? Math.min(50, Number(q.limit)) : 24,
      });
      res.json({ dishes });
    } catch (err) {
      next(err);
    }
  });

  // ── Shared Cart Routes ──────────────────────────────────────
  app.get('/api/cart', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      res.json(viewCart(db, req.auth!));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/cart/items', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = z
        .object({
          dish_id: z.string().min(1),
          quantity: z.number().int().min(1).max(20).default(1),
          replace_restaurant: z.boolean().optional(),
        })
        .parse(req.body);
      res.status(201).json(addToCart(db, req.auth!, parsed));
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/cart/items/:id', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = z.object({ quantity: z.number().int().min(0).max(20) }).parse(req.body);
      res.json(updateCartItemQuantity(db, req.auth!, paramId(req.params.id), parsed.quantity));
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/cart/items/:id', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      res.json(removeCartItem(db, req.auth!, paramId(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/cart', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      res.json(clearCart(db, req.auth!));
    } catch (err) {
      next(err);
    }
  });

  // ── Orders & Trust Boundary Routes ──────────────────────────
  app.post('/api/orders/preview', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = z
        .object({
          address_id: z.string().optional(),
          enforce_budget: z.boolean().optional(),
        })
        .parse(req.body ?? {});
      res.json(previewOrder(db, req.auth!, parsed));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orders', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = z
        .object({
          confirmation_id: z.string().min(1),
          idempotency_key: z.string().optional(),
          high_value_confirmed: z.boolean().optional(),
        })
        .parse(req.body);
      res.status(201).json(placeOrder(db, req.auth!, parsed));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/orders', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      res.json({ orders: listUserOrders(db, req.auth!) });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/orders/:id', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      res.json(getOrderById(db, req.auth!, paramId(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orders/:id/cancel', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = z.object({ reason: z.string().max(240).optional() }).parse(req.body ?? {});
      res.json(cancelOrder(db, req.auth!, paramId(req.params.id), parsed.reason));
    } catch (err) {
      next(err);
    }
  });

  // SSE live order lifecycle updates
  app.get('/api/orders/:id/events', (req, res) => {
    const orderId = paramId(req.params.id);
    const token =
      extractBearer(req) ?? (typeof req.query.token === 'string' ? req.query.token : undefined);
    let auth: AuthContext;
    try {
      auth = authenticateBearerToken(db, token);
      // Verify ownership immediately
      getOrderById(db, auth, orderId);
    } catch (err) {
      const status = err instanceof DomainError ? err.statusCode : 401;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendSnapshot = () => {
      try {
        const order = getOrderById(db, auth, orderId);
        res.write(`data: ${JSON.stringify(order)}\n\n`);
      } catch {
        // ignore if closed
      }
    };

    sendSnapshot();
    const channel = `order:${orderId}`;
    const listener = () => sendSnapshot();
    orderEvents.on(channel, listener);

    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      orderEvents.off(channel, listener);
    });
  });

  // ── Genie AI Workspace Routes ───────────────────────────────
  app.get('/api/genie/conversations', requireAuth, (req: AuthedRequest, res) => {
    res.json({ conversations: listConversations(db, req.auth!.user.id) });
  });

  app.get('/api/genie/conversations/:id', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      res.json(getConversationWithMessages(db, req.auth!.user.id, paramId(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  const genieChatSchema = z.object({
    message: z.string().min(1).max(1000),
    conversation_id: z.string().optional(),
    action: z.enum(['confirm_order', 'confirm_high_value', 'preview']).optional(),
  });

  app.post('/api/genie/chat', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = genieChatSchema.parse(req.body);
      const turn = runGenieTurn(db, req.auth!, parsed);
      res.json({ ...turn, cart: viewCart(db, req.auth!) });
    } catch (err) {
      next(err);
    }
  });

  // SSE streaming chat endpoint (streams tool trace, reply tokens, and final structured payload)
  app.post('/api/genie/chat/stream', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const parsed = genieChatSchema.parse(req.body);
      const turn = runGenieTurn(db, req.auth!, parsed);
      const cart = viewCart(db, req.auth!);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const writeEvent = (event: string, data: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      // Emit tool trace step by step
      for (const entry of turn.tool_trace) {
        writeEvent('trace', entry);
      }

      // Emit final turn payload cleanly (fast progressive rendering without layout shift)
      writeEvent('result', { ...turn, cart });
      writeEvent('done', { ok: true });
      res.end();
    } catch (err) {
      next(err);
    }
  });

  // Serve built frontend in production if present
  const webDistDir = path.join(config.repoRoot, 'web/dist');
  if (fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.get(/^(?!\/api\/|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(webDistDir, 'index.html'));
    });
  }

  // ── Error Handler ───────────────────────────────────────────
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
        details: err.details ?? null,
      });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({
        error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        code: 'BAD_REQUEST',
        details: err.issues,
      });
      return;
    }
    console.error('[api] unhandled error:', err);
    res.status(500).json({
      error: 'Internal server error',
      code: 'INTERNAL_ERROR',
    });
  });

  return app;
}
