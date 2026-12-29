
import type { Pool } from 'pg';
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
import { DomainError, safeErrorCode } from './utils/errors.js';

interface AuthedRequest extends Request {
  auth?: AuthContext;
  rawToken?: string;
}

type AsyncHandler = (
  req: Request,
  res: Response
) => Promise<void> | void;

function asyncHandler(handler: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(handler(req, res)).catch(next);
  };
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

function authOf(req: Request): AuthContext {
  const auth = (req as AuthedRequest).auth;
  if (!auth) {
    throw new DomainError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return auth;
}

export function createApp(db: Pool, options: { serveFrontend?: boolean } = {}) {
  const app = express();

  app.use(
    cors({
      origin: [
        config.webOrigin,
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:4000',
      ],
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));

  // ── Authentication middleware ──────────────────────────────

  const requireAuth = (
    req: AuthedRequest,
    _res: Response,
    next: NextFunction
  ): void => {
    void (async () => {
      const token = extractBearer(req);
      req.rawToken = token;
      req.auth = await authenticateBearerToken(db, token);
      next();
    })().catch(next);
  };

  const optionalAuth = (
    req: AuthedRequest,
    _res: Response,
    next: NextFunction
  ): void => {
    void (async () => {
      const token = extractBearer(req);

      if (token) {
        try {
          req.rawToken = token;
          req.auth = await authenticateBearerToken(db, token);
        } catch {
          // Public catalogue browsing remains available.
          req.auth = undefined;
        }
      }

      next();
    })().catch(next);
  };

  // ── Health & Metadata ──────────────────────────────────────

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

  // ── Streamable HTTP MCP Endpoint ───────────────────────────

  app.post(['/mcp', '/api/mcp'], (req, res, next) => {
    void handleMcpHttpRequest(db, req, res).catch(next);
  });

  app.get(['/mcp', '/api/mcp'], (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message:
          'Method not allowed. Use POST /mcp with Authorization: Bearer <token>.',
      },
      id: null,
    });
  });

  // ── Evaluation Token Endpoint ──────────────────────────────

  const evalTokenSchema = z.object({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    allergens: z.array(z.string()).default([]),
    city: z.string().min(2),
    budget: z.number().int().positive().max(100000),
  });

  app.post(
    '/api/eval/token',
    asyncHandler(async (req, res) => {
      const parsed = evalTokenSchema.parse(req.body);
      const result = await createEvalToken(db, parsed);
      // NEVER log the raw token.
      res.status(201).json({ token: result.token });
    })
  );

  // ── Auth Routes ────────────────────────────────────────────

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

  app.post(
    '/api/auth/signup',
    asyncHandler(async (req, res) => {
      const parsed = signupSchema.parse(req.body);
      const result = await signupUser(db, parsed);
      res.status(201).json(result);
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const parsed = z
        .object({
          email: z.string().email(),
          password: z.string().min(1),
        })
        .parse(req.body);

      const result = await loginUser(db, parsed.email, parsed.password);
      res.json(result);
    })
  );

  app.post(
    '/api/auth/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      const token = (req as AuthedRequest).rawToken;
      if (token) await revokeToken(db, token);
      res.json({ ok: true });
    })
  );

  app.get('/api/me', requireAuth, (req, res) => {
    res.json((req as AuthedRequest).auth);
  });

  const updateProfileSchema = z.object({
    name: z.string().min(2).max(80).optional(),
    city: z.string().min(2).optional(),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).nullable().optional(),
    allergens: z.array(z.string()).optional(),
    default_budget_paise: z.number().int().positive().max(2000000).optional(),
  });

  app.patch(
    '/api/me/profile',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = updateProfileSchema.parse(req.body);
      const auth = authOf(req);
      const updated = await updateProfile(db, auth.user.id, parsed);
      const cart = await viewCart(db, updated);
      res.json({ auth: updated, cart });
    })
  );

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

  app.post(
    '/api/me/addresses',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = addressSchema.parse(req.body);
      const auth = authOf(req);
      const address = await addAddress(db, auth.user.id, parsed);
      res.status(201).json({ address });
    })
  );

  // ── Catalogue Routes ────────────────────────────────────────

  app.get(
    '/api/restaurants',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const q = req.query;

      const excludeAllergens =
        typeof q.exclude_allergens === 'string' &&
        q.exclude_allergens.trim().length > 0
          ? q.exclude_allergens.split(',').map((s) => s.trim())
          : undefined;

      const result = await searchRestaurants(db, (req as AuthedRequest).auth ?? null, {
        query: typeof q.query === 'string' ? q.query : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        diet:
          typeof q.diet === 'string' &&
          ['veg', 'jain', 'eggetarian', 'nonveg'].includes(q.diet)
            ? (q.diet as DietType)
            : undefined,
        spice_level:
          typeof q.spice_level === 'string' &&
          ['mild', 'medium', 'hot'].includes(q.spice_level)
            ? (q.spice_level as SpiceLevel)
            : undefined,
        max_price_paise: q.max_price_paise
          ? Number(q.max_price_paise)
          : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta_minutes: q.max_eta_minutes
          ? Number(q.max_eta_minutes)
          : undefined,
        open_now: q.open_now === 'true',
        exclude_allergens: excludeAllergens,
        sort:
          typeof q.sort === 'string' &&
          ['rating', 'eta', 'price_low', 'name'].includes(q.sort)
            ? (q.sort as 'rating' | 'eta' | 'price_low' | 'name')
            : undefined,
      });

      res.json(result);
    })
  );

  app.get(
    '/api/restaurants/:id',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const restaurant = await getRestaurantById(db, paramId(req.params.id));
      res.json(restaurant);
    })
  );

  app.get(
    '/api/restaurants/:id/menu',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const result = await getRestaurantMenu(
        db,
        (req as AuthedRequest).auth ?? null,
        paramId(req.params.id),
        {
          category:
            typeof req.query.category === 'string'
              ? req.query.category
              : undefined,
          query:
            typeof req.query.query === 'string'
              ? req.query.query
              : undefined,
        }
      );

      res.json(result);
    })
  );

  app.get(
    '/api/dishes',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const q = req.query;

      const dishes = await searchDishes(db, (req as AuthedRequest).auth ?? null, {
        query: typeof q.query === 'string' ? q.query : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        diet:
          typeof q.diet === 'string' &&
          ['veg', 'jain', 'eggetarian', 'nonveg'].includes(q.diet)
            ? (q.diet as DietType)
            : undefined,
        spice_level:
          typeof q.spice_level === 'string' &&
          ['mild', 'medium', 'hot'].includes(q.spice_level)
            ? (q.spice_level as SpiceLevel)
            : undefined,
        max_total_paise: q.max_total_paise
          ? Number(q.max_total_paise)
          : undefined,
        max_eta_minutes: q.max_eta_minutes
          ? Number(q.max_eta_minutes)
          : undefined,
        popular_only: q.popular === 'true',
        open_now: q.open_now === 'true',
        limit: q.limit ? Math.min(50, Number(q.limit)) : 24,
      });

      res.json({ dishes });
    })
  );

  // ── Shared Cart Routes ──────────────────────────────────────

  app.get(
    '/api/cart',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await viewCart(db, authOf(req)));
    })
  );

  app.post(
    '/api/cart/items',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = z
        .object({
          dish_id: z.string().min(1),
          quantity: z.number().int().min(1).max(20).default(1),
          replace_restaurant: z.boolean().optional(),
        })
        .parse(req.body);

      const result = await addToCart(db, authOf(req), parsed);
      res.status(201).json(result);
    })
  );

  app.patch(
    '/api/cart/items/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = z
        .object({ quantity: z.number().int().min(0).max(20) })
        .parse(req.body);

      const result = await updateCartItemQuantity(
        db,
        authOf(req),
        paramId(req.params.id),
        parsed.quantity
      );

      res.json(result);
    })
  );

  app.delete(
    '/api/cart/items/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const result = await removeCartItem(
        db,
        authOf(req),
        paramId(req.params.id)
      );

      res.json(result);
    })
  );

  app.delete(
    '/api/cart',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await clearCart(db, authOf(req)));
    })
  );

  // ── Orders & Trust Boundary Routes ──────────────────────────

  app.post(
    '/api/orders/preview',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = z
        .object({
          address_id: z.string().optional(),
          enforce_budget: z.boolean().optional(),
        })
        .parse(req.body ?? {});

      res.json(await previewOrder(db, authOf(req), parsed));
    })
  );

  app.post(
    '/api/orders',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = z
        .object({
          confirmation_id: z.string().min(1),
          idempotency_key: z.string().optional(),
          high_value_confirmed: z.boolean().optional(),
        })
        .parse(req.body);

      const result = await placeOrder(db, authOf(req), parsed);
      res.status(201).json(result);
    })
  );

  app.get(
    '/api/orders',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({ orders: await listUserOrders(db, authOf(req)) });
    })
  );

  app.get(
    '/api/orders/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(
        await getOrderById(db, authOf(req), paramId(req.params.id))
      );
    })
  );

  app.post(
    '/api/orders/:id/cancel',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = z
        .object({ reason: z.string().max(240).optional() })
        .parse(req.body ?? {});

      const result = await cancelOrder(
        db,
        authOf(req),
        paramId(req.params.id),
        parsed.reason
      );

      res.json(result);
    })
  );

  // ── SSE live order lifecycle updates ────────────────────────

  app.get(
    '/api/orders/:id/events',
    asyncHandler(async (req, res) => {
      const orderId = paramId(req.params.id);
      const token =
        extractBearer(req) ??
        (typeof req.query.token === 'string' ? req.query.token : undefined);

      let auth: AuthContext;

      try {
        auth = await authenticateBearerToken(db, token);
        // Verify ownership before opening the stream.
        await getOrderById(db, auth, orderId);
      } catch (err) {
        const status = err instanceof DomainError ? err.statusCode : 401;
        res.status(status).json({
          error: err instanceof Error ? err.message : 'Unauthorized',
        });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      let closed = false;

      const sendSnapshot = async (): Promise<void> => {
        if (closed) return;

        try {
          const order = await getOrderById(db, auth, orderId);
          if (!closed) {
            res.write(`data: ${JSON.stringify(order)}\n\n`);
          }
        } catch {
          // Ignore failures after the client disconnects.
        }
      };

      await sendSnapshot();

      const channel = `order:${orderId}`;
      const listener = () => {
        void sendSnapshot();
      };

      orderEvents.on(channel, listener);

      const keepAlive = setInterval(() => {
        if (!closed) res.write(': keepalive\n\n');
      }, 15000);

      req.on('close', () => {
        closed = true;
        clearInterval(keepAlive);
        orderEvents.off(channel, listener);
      });
    })
  );

  // ── Genie AI Workspace Routes ───────────────────────────────

  app.get(
    '/api/genie/conversations',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = authOf(req);
      const conversations = await listConversations(db, auth.user.id);
      res.json({ conversations });
    })
  );

  app.get(
    '/api/genie/conversations/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = authOf(req);
      const conversation = await getConversationWithMessages(
        db,
        auth.user.id,
        paramId(req.params.id)
      );

      res.json(conversation);
    })
  );

  const genieChatSchema = z.object({
    message: z.string().min(1).max(1000),
    conversation_id: z.string().optional(),
    action: z.enum(['confirm_order', 'confirm_high_value', 'preview']).optional(),
  });

  app.post(
    '/api/genie/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = genieChatSchema.parse(req.body);
      const auth = authOf(req);

      const turn = await runGenieTurn(db, auth, parsed);
      const cart = await viewCart(db, auth);

      res.json({ ...turn, cart });
    })
  );

  // SSE streaming chat endpoint.
  app.post(
    '/api/genie/chat/stream',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = genieChatSchema.parse(req.body);
      const auth = authOf(req);

      const turn = await runGenieTurn(db, auth, parsed);
      const cart = await viewCart(db, auth);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const writeEvent = (event: string, data: unknown) => {
        res.write(
          `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
        );
      };

      for (const entry of turn.tool_trace) {
        writeEvent('trace', entry);
      }

      writeEvent('result', { ...turn, cart });
      writeEvent('done', { ok: true });
      res.end();
    })
  );

  // API/MCP routes must never return the frontend or Express HTML 404.
  app.use(['/api', '/mcp'], (_req, res) => {
    res.status(404).json({ error: 'API route not found', code: 'NOT_FOUND' });
  });

  // ── Serve built frontend in standalone production ───────────

  const webDistDir = path.join(config.repoRoot, 'web/dist');

  if (options.serveFrontend !== false && fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));

    app.get(/^(?!\/(?:api|mcp)(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(webDistDir, 'index.html'));
    });
  }

  // ── Error Handler ───────────────────────────────────────────

  app.use(
    (
      err: unknown,
      _req: Request,
      res: Response,
      _next: NextFunction
    ) => {
      if (res.headersSent) {
        _next(err);
        return;
      }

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
          error: err.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; '),
          code: 'BAD_REQUEST',
          details: err.issues,
        });
        return;
      }

      // express.json() reports malformed JSON as a 400, not a server error.
      if (typeof err === 'object' && err !== null && 'status' in err &&
          (err.status === 400 || err.status === 413)) {
        res.status(err.status).json({
          error: err.status === 400 ? 'Invalid request body' : 'Request body too large',
          code: 'BAD_REQUEST',
        });
        return;
      }

      console.error('[api] unhandled error:', safeErrorCode(err));

      res.status(500).json({
        error: 'Internal server error',
        code: 'INTERNAL_ERROR',
      });
    }
  );

  return app;
}
