import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { config } from './config/env.js';

import { authRoutes } from './routes/auth.js';
import { transactionRoutes } from './routes/transactions.js';
import { assetRoutes } from './routes/assets.js';
import { watchlistRoutes } from './routes/watchlist.js';
import { marketRoutes } from './routes/market.js';
import { backupRoutes } from './routes/backup.js';
import { lineRoutes } from './routes/line.js';

/** 框架本身丟出的錯誤，轉成與其他 API 相同的格式 */
const CLIENT_ERRORS: Record<number, { code: string; message: string }> = {
  400: { code: 'BAD_REQUEST', message: '請求內容格式不正確' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: '資料量過大，請分批處理' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '不支援的資料格式' },
  429: { code: 'RATE_LIMITED', message: '操作過於頻繁，請稍後再試' },
};

/** 建立 API 應用程式；不連線資料庫、不啟動排程也不監聽連接埠 */
export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.NODE_ENV === 'development' ? 'info' : 'warn',
    },
    trustProxy: config.TRUST_PROXY || false,
  });

  app.setErrorHandler((err: FastifyError, request, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return reply.status(status).send({
        success: false,
        error: CLIENT_ERRORS[status] ?? { code: err.code ?? 'BAD_REQUEST', message: err.message },
      });
    }
    // 內部錯誤只寫入日誌，不把資料庫訊息回傳給使用者
    request.log.error(err);
    return reply.status(500).send({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: '伺服器發生錯誤，請稍後再試' },
    });
  });

  // 1. Plugins
  await app.register(cors, {
    origin: config.CORS_ORIGINS.split(',').map((s) => s.trim()),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });

  await app.register(cookie, {
    secret: config.COOKIE_SECRET,
  });

  await app.register(jwt, {
    secret: config.JWT_SECRET,
    sign: { algorithm: 'HS256' },
    verify: { algorithms: ['HS256'] },
  });

  await app.register(rateLimit, {
    max: 200,
    timeWindow: '1 minute',
  });

  // 2. Health Check
  app.get('/health', async () => ({
    status: 'ok',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  }));

  // 3. API Routes
  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(transactionRoutes, { prefix: '/api/v1/transactions' });
  await app.register(assetRoutes, { prefix: '/api/v1/assets' });
  await app.register(watchlistRoutes, { prefix: '/api/v1/watchlist' });
  await app.register(marketRoutes, { prefix: '/api/v1/market' });
  await app.register(backupRoutes, { prefix: '/api/v1/backup' });
  await app.register(lineRoutes, { prefix: '/api/v1/line' });

  return app;
}
