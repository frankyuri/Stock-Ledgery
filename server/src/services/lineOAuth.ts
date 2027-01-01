import crypto from 'node:crypto';
import axios from 'axios';
import { config } from '../config/env.js';
import { redis } from '../plugins/redis.js';

/**
 * LINE Login 授權流程
 *
 * state：`<mode>.<nonce>.<簽章>`，內容存於 Redis（10 分鐘、讀取即刪除）。
 * nonce 另存於發起瀏覽器的 httpOnly cookie，回呼時兩者必須一致，
 * 否則攻擊者可以把自己的授權網址丟給受害者，使其登入或綁定到錯誤的帳號。
 *
 * ticket：LINE 驗證成功但尚無對應帳號時發出的一次性憑證，
 * 讓使用者在註冊或登入既有帳號時完成綁定。LINE 身分只存在伺服器端，不經過網址或前端。
 */

export const OAUTH_TTL_SECONDS = 600;

export const NONCE_COOKIE = 'line_oauth';
export const TICKET_COOKIE = 'line_ticket';

const cookieOptions = (path: string) =>
  ({
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'lax',
    path,
  }) as const;
export const nonceCookie = cookieOptions('/api/v1/line');
export const ticketCookie = cookieOptions('/api/v1/auth');

export type OAuthMode = 'login' | 'bind';

export interface LineProfile {
  lineUserId: string;
  lineDisplayName: string | null;
}

const stateKey = crypto
  .createHmac('sha256', config.JWT_SECRET)
  .update('stocktify:line-oauth-state')
  .digest();

const sign = (value: string) =>
  crypto.createHmac('sha256', stateKey).update(value).digest('base64url');

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function isLineLoginConfigured(): boolean {
  return Boolean(config.LINE_CHANNEL_ID && config.LINE_CHANNEL_SECRET);
}

/** 建立授權網址；nonce 需寫入發起瀏覽器的 cookie */
export async function startLineOAuth(
  mode: OAuthMode,
  userId?: string
): Promise<{ authorizeUrl: string; nonce: string }> {
  const nonce = crypto.randomBytes(24).toString('base64url');
  const payload = `${mode}.${nonce}`;
  await redis.set(
    `line:state:${nonce}`,
    JSON.stringify({ mode, userId }),
    'EX',
    OAUTH_TTL_SECONDS
  );

  const query = new URLSearchParams({
    response_type: 'code',
    client_id: config.LINE_CHANNEL_ID,
    redirect_uri: config.LINE_OAUTH_REDIRECT_URI,
    state: `${payload}.${sign(payload)}`,
    scope: 'profile openid',
  });
  return { authorizeUrl: `https://access.line.me/oauth2/v2.1/authorize?${query}`, nonce };
}

/** 僅用來決定錯誤時要導回哪一頁，不代表 state 有效 */
export function peekMode(state: string | undefined): OAuthMode {
  return state?.startsWith('bind.') ? 'bind' : 'login';
}

/** 驗證並作廢 state；簽章、瀏覽器或時效不符都回傳 null */
export async function consumeState(
  state: string | undefined,
  cookieNonce: string | undefined
): Promise<{ mode: OAuthMode; userId?: string } | null> {
  const [mode, nonce, signature, ...rest] = (state ?? '').split('.');
  if (!mode || !nonce || !signature || rest.length > 0) return null;
  if (!safeEqual(signature, sign(`${mode}.${nonce}`))) return null;
  if (!cookieNonce || !safeEqual(cookieNonce, nonce)) return null;

  const stored = await redis.getdel(`line:state:${nonce}`);
  return stored ? JSON.parse(stored) : null;
}

/** 以授權碼換取 LINE 使用者資料 */
export async function fetchLineProfile(code: string): Promise<LineProfile> {
  const tokenRes = await axios.post(
    'https://api.line.me/oauth2/v2.1/token',
    new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.LINE_OAUTH_REDIRECT_URI,
      client_id: config.LINE_CHANNEL_ID,
      client_secret: config.LINE_CHANNEL_SECRET,
    }).toString(),
    { timeout: 10_000, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
  );
  const profileRes = await axios.get('https://api.line.me/v2/profile', {
    timeout: 10_000,
    headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
  });
  return {
    lineUserId: profileRes.data.userId,
    lineDisplayName: profileRes.data.displayName ?? null,
  };
}

export async function createLineTicket(profile: LineProfile): Promise<string> {
  const ticket = crypto.randomBytes(32).toString('base64url');
  await redis.set(
    `line:ticket:${sha256(ticket)}`,
    JSON.stringify(profile),
    'EX',
    OAUTH_TTL_SECONDS
  );
  return ticket;
}

export async function consumeLineTicket(ticket: string | undefined): Promise<LineProfile | null> {
  if (!ticket) return null;
  const stored = await redis.getdel(`line:ticket:${sha256(ticket)}`);
  return stored ? JSON.parse(stored) : null;
}
