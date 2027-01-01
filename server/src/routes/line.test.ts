import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';

// 以記憶體取代 Redis 與資料庫，不連線任何外部服務
vi.mock('../plugins/redis.js', () => {
  const store = new Map<string, string>();
  return {
    redis: {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => void store.set(key, value),
      getdel: async (key: string) => {
        const value = store.get(key) ?? null;
        store.delete(key);
        return value;
      },
    },
  };
});
vi.mock('../plugins/prisma.js', () => ({ prisma: {} }));

const { buildApp } = await import('../app.js');

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp();
});
afterAll(() => app.close());

describe('POST /api/v1/line/webhook', () => {
  // 刻意保留空白與跳脫字元：重新序列化後就會與簽章不符
  const body = '{ "events": [], "note": "\\u4e2d" }';
  const sign = (payload: string, secret = 'test-messaging-secret') =>
    crypto.createHmac('sha256', secret).update(payload).digest('base64');
  const send = (payload: string, signature?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/line/webhook',
      headers: {
        'content-type': 'application/json',
        ...(signature !== undefined ? { 'x-line-signature': signature } : {}),
      },
      payload,
    });

  it('簽章正確時接受', async () => {
    const res = await send(body, sign(body));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it.each([
    ['缺少簽章', body, undefined],
    ['空白簽章', body, ''],
    ['長度不符的簽章', body, 'AAAA'],
    ['其他密鑰的簽章', body, sign(body, 'other-secret')],
    ['內容遭竄改', `${body} `, sign(body)],
  ])('%s時回傳 401', async (_label, payload, signature) => {
    expect((await send(payload, signature)).statusCode).toBe(401);
  });
});

describe('GET /api/v1/line/oauth', () => {
  const start = async () => {
    const res = await app.inject('/api/v1/line/oauth/login');
    const state = new URL(res.headers.location!).searchParams.get('state')!;
    const nonce = res.cookies.find((c) => c.name === 'line_oauth')!;
    return { res, state, nonce };
  };
  const callback = (state: string, nonce?: string) =>
    app.inject({
      url: '/api/v1/line/oauth/callback',
      query: { error: 'access_denied', state },
      cookies: nonce ? { line_oauth: nonce } : {},
    });

  it('登入起點不需驗證並導向 LINE', async () => {
    const { res, nonce } = await start();
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/^https:\/\/access\.line\.me\//);
    expect(nonce).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
  });

  it('綁定起點仍需登入', async () => {
    expect((await app.inject('/api/v1/line/oauth/start')).statusCode).toBe(401);
  });

  it('state 只能使用一次', async () => {
    const { state, nonce } = await start();
    expect((await callback(state, nonce.value)).headers.location).toContain('auth_denied');
    expect((await callback(state, nonce.value)).headers.location).toContain('state_expired');
  });

  it('state 必須由同一個瀏覽器帶回，且不可竄改', async () => {
    const { state, nonce } = await start();
    expect((await callback(state)).headers.location).toContain('state_expired');
    expect((await callback(state, 'other')).headers.location).toContain('state_expired');
    const forged = state.replace(/^login/, 'bind');
    expect((await callback(forged, nonce.value)).headers.location).toContain('state_expired');
  });
});
