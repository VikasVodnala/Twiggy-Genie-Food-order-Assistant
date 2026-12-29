// Explicit native ESM; do not import the compiled backend at module load.
export default async function apiHandler(req, res) {
  try {
    const { default: handler } = await import('../server/dist/serverless.js');
    await handler(req, res);
  } catch (error) {
    // Avoid printing exceptions that may contain connection strings or secrets.
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
      ? error.code
      : 'UNKNOWN';
    console.error('[api] Backend load/invocation failed:', code);

    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({
        error: 'API could not start',
        code: 'API_LOAD_FAILED',
      }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
