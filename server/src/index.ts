import { config } from './config.js';
import { getDb } from './database/db.js';
import { seedDatabase } from './database/seed.js';
import { createApp } from './app.js';
import { startOrderSimulator, stopOrderSimulator } from './services/simulator.js';

const db = getDb();

if (config.autoSeed) {
  const count = (db.prepare('SELECT COUNT(*) as cnt FROM restaurants').get() as { cnt: number }).cnt;
  if (count === 0) {
    const res = seedDatabase(db);
    console.log(`[startup] Auto-seeded ${res.restaurants} restaurants & ${res.dishes} dishes.`);
  }
}

const app = createApp(db);
startOrderSimulator(db);

const server = app.listen(config.port, config.host, () => {
  console.log(`[twiggy-genie] API + MCP server listening at http://${config.host}:${config.port}`);
  console.log(`[twiggy-genie] MCP Streamable HTTP endpoint: http://${config.host}:${config.port}/mcp`);
  console.log(`[twiggy-genie] Eval token endpoint enabled: ${config.allowEvalToken}`);
});

const shutdown = () => {
  stopOrderSimulator();
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
