import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // 明確指定所有設定，測試不會讀到開發者自己的 server/.env
    env: {
      NODE_ENV: 'test',
      TRUST_PROXY: '',
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/test',
      REDIS_URL: 'redis://127.0.0.1:1',
      JWT_SECRET: 'unit-test-jwt-0123456789',
      JWT_REFRESH_SECRET: 'unit-test-refresh-0123456789',
      COOKIE_SECRET: 'unit-test-cookie-0123456789',
      CORS_ORIGINS: 'http://localhost:5173',
      FRONTEND_URL: 'http://localhost:5173',
      LINE_CHANNEL_ID: 'test-channel',
      LINE_CHANNEL_SECRET: 'test-login-secret',
      LINE_CHANNEL_ACCESS_TOKEN: '',
      LINE_MESSAGING_CHANNEL_SECRET: 'test-messaging-secret',
      LINE_OAUTH_REDIRECT_URI: 'http://localhost:8080/api/v1/line/oauth/callback',
    },
  },
});
