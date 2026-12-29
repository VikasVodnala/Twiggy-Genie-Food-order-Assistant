
import { getDb, closeDb, initializeDatabase } from './db.js';
import { seedDatabase } from './seed.js';

async function main(): Promise<void> {
  const db = getDb();

  try {
    await initializeDatabase(db);
    const result = await seedDatabase(db);

    console.log(
      `[seed] Seeded ${result.restaurants} restaurants, ${result.dishes} dishes (demo user created: ${result.demoUserCreated})`
    );
  } finally {
    await closeDb();
  }
}

main().catch((error: unknown) => {
  console.error('[seed] Failed to seed database:', error);
  process.exitCode = 1;
});
