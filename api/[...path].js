
import handler from '../server/dist/index.js';

export default async function apiHandler(req, res) {
  try {
    return await handler(req, res);
  } catch (error) {
    console.error('[api] Server error:', error);

    if (!res.headersSent) {
      return res.status(500).json({
        error: 'Internal server error',
        message: 'Please try again later.',
      });
    }
  }
}
