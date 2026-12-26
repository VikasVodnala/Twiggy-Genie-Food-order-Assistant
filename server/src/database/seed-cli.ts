import { getDb } from './db.js';
import { seedDatabase } from './seed.js';

const db = getDb();
const result = seedDatabase(db);
console.log(
  `[seed] Seeded ${result.restaurants} restaurants, ${result.dishes} dishes (demo user created: ${result.demoUserCreated})`
);
