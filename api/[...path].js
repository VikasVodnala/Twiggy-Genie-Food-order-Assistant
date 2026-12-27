
module.exports = async function handler(req, res) {
  try {
    const server = await import('../server/dist/index.js');
    return await server.default(req, res);
  } catch (error) {
    console.error('[api] Failed to load server:', error);

    if (!res.headersSent) {
      res.status(500).json({
        error: 'Internal server error',
        message: 'The API server could not start.',
      });
    }
  }
};
