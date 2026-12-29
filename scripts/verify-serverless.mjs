import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// Never use the production database from the shell or a local .env file.
// If provided, TEST_DATABASE_URL must point to a disposable PostgreSQL DB.
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (testDatabaseUrl && testDatabaseUrl === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must identify a separate disposable database.');
}
process.env.DATABASE_URL = '';
process.env.AUTO_SEED = 'true';
process.env.NODE_ENV = 'production';

const { default: handler } = await import('../api/index.mjs');
const { closeDb } = await import('../server/dist/database/db.js');
const server = createServer((req, res) => { void handler(req, res); });
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;

async function jsonRequest(path, expectedStatus, options = {}) {
  const response = await fetch(base + path, options);
  assert.equal(response.status, expectedStatus, path);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/);
  return response.json();
}

try {
  const missing = await jsonRequest('/api/health', 503);
  assert.equal(missing.code, 'DATABASE_URL_MISSING');
  console.log('PASS: missing DATABASE_URL returns structured 503 JSON');

  process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/unused';
  const unreachable = await jsonRequest('/api/health', 503);
  assert.equal(unreachable.code, 'DATABASE_UNAVAILABLE');
  await closeDb();
  console.log('PASS: unreachable PostgreSQL returns structured 503 JSON');

  if (testDatabaseUrl) {
    process.env.DATABASE_URL = testDatabaseUrl;
    const [health, health2] = await Promise.all([
      jsonRequest('/api/health', 200),
      jsonRequest('/api/health', 200),
    ]);
    assert.equal(health.ok, true);
    assert.equal(health2.ok, true);

    const catalogue = await jsonRequest('/api/restaurants?city=Hyderabad', 200);
    assert.ok(Array.isArray(catalogue.restaurants));
    assert.ok(catalogue.restaurants.length > 0);

    for (const path of ['/api', '/api/index', '/api/unknown-verification-route']) {
      const result = await jsonRequest(path, 404);
      assert.equal(result.code, 'NOT_FOUND');
    }
    await jsonRequest('/mcp', 405);
    await jsonRequest('/api/mcp', 405);
    await jsonRequest('/api/me', 401);
    await jsonRequest('/api/auth/login', 400, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{broken',
    });
    console.log('PASS: concurrent cold starts, seeded catalogue, API 404, MCP paths, auth and invalid JSON');
  } else {
    console.log('SKIP: live PostgreSQL checks require an explicit disposable TEST_DATABASE_URL');
  }
} finally {
  await new Promise(resolve => server.close(resolve));
  await closeDb();
}
