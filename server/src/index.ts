import { config } from './config.js';
import { getReadyDb } from './bootstrap.js';
import { closeDb } from './database/db.js';
import { createApp } from './app.js';
import { startOrderSimulator, stopOrderSimulator } from './services/simulator.js';
import { safeErrorCode } from './utils/errors.js';

// This entry point is exclusively for the long-running local/standalone server.
// Vercel imports serverless.ts through api/index.mjs instead.
async function startLocalServer(): Promise<void> {
  const db = await getReadyDb();
  const app = createApp(db);

  if (config.simulatorEnabled) startOrderSimulator(db);

  const server = app.listen(config.port, config.host, () => {
    console.log(`[twiggy-genie] API + MCP server listening at http://${config.host}:${config.port}`);
    console.log(`[twiggy-genie] MCP Streamable HTTP endpoint: http://${config.host}:${config.port}/mcp`);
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
}

startLocalServer().catch(async (error: unknown) => {
  console.error('[startup] Failed to start server:', safeErrorCode(error));
  try {
    await closeDb();
  } finally {
    process.exitCode = 1;
  }
});
