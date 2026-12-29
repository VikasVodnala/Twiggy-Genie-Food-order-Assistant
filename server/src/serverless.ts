import { createApp } from './app.js';
import { getReadyDb } from './bootstrap.js';
import { safeErrorCode } from './utils/errors.js';
import type { IncomingMessage, ServerResponse } from 'node:http';

let app: ReturnType<typeof createApp> | undefined;

/** Serverless entry: importing this module never opens a database or listener. */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    const db = await getReadyDb();
    app ??= createApp(db, { serveFrontend: false });
    app(req, res);
  } catch (error: unknown) {
    const code = safeErrorCode(error);
    console.error('[startup] Initialization failed:', code);

    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({
        error: 'Server initialization failed',
        code: code === 'DATABASE_URL_MISSING' ? code : 'DATABASE_UNAVAILABLE',
      }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
