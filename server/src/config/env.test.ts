import { randomBytes } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { loadConfig } from './env.js';

const secret = () => randomBytes(32).toString('hex');
const production = () => ({
  NODE_ENV: 'production',
  DATABASE_URL: `postgresql://stocktify:${secret()}@postgres:5432/stocktify_db`,
  JWT_SECRET: secret(),
  JWT_REFRESH_SECRET: secret(),
  COOKIE_SECRET: secret(),
});

describe('loadConfig', () => {
  it('正式環境使用隨機密鑰時可啟動', () => {
    expect(loadConfig(production()).NODE_ENV).toBe('production');
  });

  it.each([
    ['缺少', { JWT_SECRET: undefined }],
    ['空白', { COOKIE_SECRET: '' }],
    ['太短', { JWT_SECRET: 'x7Gk2pQ9vL4mZ8wR' }],
    ['舊版 docker-compose 密鑰', { JWT_SECRET: 'stocktify_production_jwt_secret_key_2026' }],
    ['舊版範例密鑰', { COOKIE_SECRET: 'your_cookie_secret_key_change_in_production' }],
    ['重複字元', { JWT_REFRESH_SECRET: 'a'.repeat(64) }],
    ['範例資料庫密碼', { DATABASE_URL: 'postgresql://s:stocktify_password@postgres:5432/db' }],
  ])('正式環境拒絕%s', (_label, patch) => {
    expect(() => loadConfig({ ...production(), ...patch })).toThrow('伺服器無法啟動');
  });

  it('正式環境拒絕共用同一個密鑰', () => {
    const shared = secret();
    expect(() =>
      loadConfig({ ...production(), JWT_SECRET: shared, COOKIE_SECRET: shared })
    ).toThrow('必須各自使用不同的值');
  });

  it('錯誤訊息不會印出密鑰內容', () => {
    const leaked = 'stocktify_production_jwt_secret_key_2026';
    expect(() => loadConfig({ ...production(), JWT_SECRET: leaked })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(leaked) })
    );
  });

  it('不接受會讓 X-Forwarded-For 可被偽造的代理設定', () => {
    expect(() => loadConfig({ ...production(), TRUST_PROXY: 'true' })).toThrow('TRUST_PROXY');
    expect(loadConfig({ ...production(), TRUST_PROXY: 'loopback' }).TRUST_PROXY).toBe('loopback');
  });
});
