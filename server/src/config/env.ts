import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const PRODUCTION_SECRET_MIN_LENGTH = 32;

/** 曾出現在範例檔、docker-compose 或常見教學中的假密鑰 */
const PLACEHOLDER_PATTERN =
  /your[_-]|change[_-]?(me|in|this)|placeholder|example|secret_key|stocktify_(production|password)|^(password|postgres|secret)$/i;

const SECRET_KEYS = ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'COOKIE_SECRET'] as const;

const secret = z
  .string({ error: '未設定（可用 `openssl rand -hex 32` 產生）' })
  .min(16, '至少需 16 個字元（可用 `openssl rand -hex 32` 產生）');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().default(8080),
    HOST: z.string().default('0.0.0.0'),
    // 位於反向代理（Nginx / Cloudflare）之後時必須設定，否則限流會把所有人視為同一個 IP。
    // 填代理的 IP / CIDR，或 loopback、uniquelocal（Docker 內網）等名稱，以逗號分隔。
    // 不接受 true 或層數：那會讓任何人偽造 X-Forwarded-For 繞過限流
    TRUST_PROXY: z
      .string()
      .trim()
      .regex(/^(?!true$|\d+$)/, '請填代理的 IP / CIDR，或 loopback、uniquelocal')
      .default(''),
    DATABASE_URL: z.string({ error: '未設定' }).min(1, '未設定'),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    JWT_SECRET: secret,
    JWT_REFRESH_SECRET: secret,
    COOKIE_SECRET: secret,
    CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:4173'),
    YAHOO_BASE_URL: z.string().default('https://query1.finance.yahoo.com'),
    YAHOO_USER_AGENT: z.string().default('Mozilla/5.0'),
    // LINE Login channel（登入與綁定）
    LINE_CHANNEL_ID: z.string().default(''),
    LINE_CHANNEL_SECRET: z.string().default(''),
    // LINE Messaging API channel（推播與 Webhook）；secret 留空時沿用 LINE_CHANNEL_SECRET
    LINE_CHANNEL_ACCESS_TOKEN: z.string().default(''),
    LINE_MESSAGING_CHANNEL_SECRET: z.string().default(''),
    LINE_OAUTH_REDIRECT_URI: z
      .string()
      .default('http://localhost:8080/api/v1/line/oauth/callback'),
    FRONTEND_URL: z
      .string()
      .default('http://localhost:5173')
      .transform((v) => v.replace(/\/+$/, '')),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const fail = (key: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message });

    for (const key of SECRET_KEYS) {
      const value = env[key];
      if (value.length < PRODUCTION_SECRET_MIN_LENGTH) {
        fail(key, `正式環境至少需 ${PRODUCTION_SECRET_MIN_LENGTH} 個字元`);
      } else if (PLACEHOLDER_PATTERN.test(value) || new Set(value).size < 8) {
        fail(key, '正式環境不可使用範例或容易猜測的密鑰');
      }
    }
    if (new Set(SECRET_KEYS.map((key) => env[key])).size < SECRET_KEYS.length) {
      fail('JWT_SECRET', `${SECRET_KEYS.join('、')} 必須各自使用不同的值`);
    }

    try {
      const password = decodeURIComponent(new URL(env.DATABASE_URL).password);
      if (PLACEHOLDER_PATTERN.test(password)) {
        fail('DATABASE_URL', '正式環境不可使用範例資料庫密碼');
      }
    } catch {
      fail('DATABASE_URL', '不是有效的連線網址（密碼含特殊字元時需做 URL 編碼）');
    }
  });

export type AppConfig = z.output<typeof envSchema>;

/** 解析並檢查環境變數；錯誤訊息只列出變數名稱，不會印出內容 */
export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}：${i.message}`);
    throw new Error(`環境變數設定有誤，伺服器無法啟動：\n${problems.join('\n')}`);
  }
  return parsed.data;
}

export const config = loadConfig(process.env);
