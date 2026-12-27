
import { config } from './config.js';
import { getDb, initializeDatabase, closeDb } from './database/db.js';
import { seedDatabase } from './database/seed.js';
import { createApp } from './app.js';
import { startOrderSimulator, stopOrderSimulator } from './services/simulator.js';

const db = getDb();

let initializationPromise: Promise<void> | undefined;

async function initialize(): Promise<void> {
  await initializeDatabase(db);

  if (config.autoSeed) {
    const result = await db.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM restaurants'
    );

    const count = Number(result.rows[0]?.count ?? 0);

    if (count === 0) {
      const seeded = await seedDatabase(db);

      console.log(
        `[startup] Auto-seeded ${seeded.restaurants} restaurants and ${seeded.dishes} dishes.`
      );
    }
  }
}

function ensureInitialized(): Promise<void> {
  initializationPromise ??= initialize().catch((error: unknown) => {
    initializationPromise = undefined;
    throw error;
  });

  return initializationPromise;
}

const app = createApp(db);

/**
 * Vercel serverless entry point.
 * Initialization is shared across requests in the same runtime.
 */
const handler = async (
  req: Parameters<typeof app>[0],
  res: Parameters<typeof app>[1]
): Promise<void> => {
  try {
    await ensureInitialized();
    app(req, res);
  } catch (error) {
    console.error('[startup] Initialization failed:', error);

    if (!res.headersSent) {
      res.status(500).json({
        error: 'Server initialization failed',
        message: 'Please try again later.',
      });
    }
  }
};

export default handler;

/**
 * Local development server.
 * Vercel imports the default handler and does not execute this block.
 */
if (process.env.VERCEL !== '1') {
  const startLocalServer = async (): Promise<void> => {
    await ensureInitialized();

    if (config.autoSeed) {
      console.log('[startup] Database initialization and seeding complete.');
    }

    if (config.simulatorEnabled) {
      startOrderSimulator(db);
    }

    const server = app.listen(config.port, config.host, () => {
      console.log(
        `[twiggy-genie] API + MCP server listening at http://${config.host}:${config.port}`
      );
      console.log(
        `[twiggy-genie] MCP Streamable HTTP endpoint: http://${config.host}:${config.port}/mcp`
      );
      console.log(
        `[twiggy-genie] Eval token endpoint enabled: ${config.allowEvalToken}`
      );
    });

    let shuttingDown = false;

    const shutdown = (): void => {
      if (shuttingDown) return;
      shuttingDown = true;

      stopOrderSimulator();

      server.close(async () => {
        try {
          await closeDb();
        } finally {
          process.exit(0);
        }
      });
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  };

  startLocalServer().catch(async (error: unknown) => {
    console.error('[startup] Failed to start server:', error);

    try {
      await closeDb();
    } finally {
      process.exitCode = 1;
    }
  });
}
