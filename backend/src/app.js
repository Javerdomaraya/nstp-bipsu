import express from 'express';
import helmet from 'helmet';
import { createCorsMiddleware, validateCookieRequestOrigin } from './config/cors.js';
import { isPostgresReady } from './db/prisma.js';
import { errorHandler } from './middleware/errorHandler.js';
import { notFound } from './middleware/notFound.js';
import { assertRateLimitConfiguration, isRateLimitStoreReady } from './middleware/rateLimit.js';
import { logger } from './utils/logger.js';
import apiRouter from './routes/index.js';

export function createApp() {
  const app = express();

  const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.NODE_ENV === 'production' ? '1' : '0'));
  if (!Number.isInteger(trustedProxyHops) || trustedProxyHops < 0 || trustedProxyHops > 2) throw new Error('TRUST_PROXY_HOPS must be an integer between 0 and 2.');
  assertRateLimitConfiguration();
  app.set('trust proxy', trustedProxyHops);
  app.use(helmet());
  app.use(createCorsMiddleware());
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    const started = Date.now();
    res.once('finish', () => {
      if (res.statusCode === 429 || res.statusCode >= 500) {
        logger.warn('API request degraded', { method: req.method, status: res.statusCode, durationMs: Date.now() - started });
      }
    });
    next();
  });
  app.use('/api', validateCookieRequestOrigin);

  app.get('/health', async (req, res) => {
    const [databaseReady, rateLimitReady] = await Promise.all([isPostgresReady(), isRateLimitStoreReady()]);
    const ready = databaseReady && rateLimitReady;
    res.set('Cache-Control', 'no-store');
    res.status(ready ? 200 : 503).json({
      ok: ready,
      service: 'nstp-express-api',
      database: {
        provider: 'postgresql',
        ready: databaseReady,
      },
      rateLimit: { ready: rateLimitReady },
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/live', (_req, res) => res.set('Cache-Control', 'no-store').json({ ok: true }));

  app.use('/api', apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
