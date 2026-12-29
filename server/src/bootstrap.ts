import { config } from './config.js';
import { getDb, initializeDatabase } from './database/db.js';
import { seedDatabaseIfEmpty } from './database/seed.js';
import type { Pool } from 'pg';

let ready: Promise<Pool> | undefined;

/** One in-flight initialization per runtime; failed attempts can be retried. */
export function getReadyDb(): Promise<Pool> {
  ready ??= (async () => {
    const db = getDb();
    await initializeDatabase(db);
    if (config.autoSeed) {
      const seeded = await seedDatabaseIfEmpty(db);
      if (seeded) {
        console.log(`[startup] Auto-seeded ${seeded.restaurants} restaurants and ${seeded.dishes} dishes.`);
      }
    }
    return db;
  })().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });

  return ready;
}
