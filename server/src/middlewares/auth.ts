import type { FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'node:crypto';
import { prisma } from '../plugins/prisma.js';
import { config } from '../config/env.js';

const REFRESH_TOKEN_DAYS = 30;
/** 多個分頁可能同時拿同一個權杖換發；在這段時間內視為正常並各自換發，超過才當作遭竊重放 */
const ROTATION_GRACE_MS = 10_000;

export interface TokenPayload {
  userId: string;
  email: string;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: TokenPayload;
    user: TokenPayload;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateTokens(fastify: any, payload: TokenPayload) {
  const accessToken = fastify.jwt.sign(payload, { expiresIn: '15m' });
  const rawRefreshToken = crypto.randomBytes(32).toString('hex');
  return { accessToken, rawRefreshToken };
}

/** Refresh Token 無法使用；code 會回傳給前端 */
export class RefreshTokenError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const refreshCookieOptions = {
  httpOnly: true,
  secure: config.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/api/v1/auth',
} as const;

export function setRefreshCookie(reply: FastifyReply, rawToken: string) {
  reply.setCookie('rt', rawToken, {
    ...refreshCookieOptions,
    maxAge: REFRESH_TOKEN_DAYS * 24 * 60 * 60,
  });
}

export function clearRefreshCookie(reply: FastifyReply) {
  reply.clearCookie('rt', refreshCookieOptions);
}

/** 建立登入 Session：寫入 Refresh Token 與 Cookie，並回傳 Access Token */
export async function startSession(
  request: FastifyRequest,
  reply: FastifyReply,
  user: { id: string; email: string }
): Promise<string> {
  const { accessToken, rawRefreshToken } = generateTokens(request.server, {
    userId: user.id,
    email: user.email,
  });
  await storeRefreshToken(user.id, rawRefreshToken, request.headers['user-agent'], request.ip);
  setRefreshCookie(reply, rawRefreshToken);
  return accessToken;
}

export async function authenticate(request: FastifyRequest, reply: FastifyReply) {
  try {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.status(401).send({
        success: false,
        error: { code: 'UNAUTHORIZED', message: '缺少或無效的身分驗證憑證' },
      });
    }

    const token = authHeader.slice(7);
    const decoded = await (request.server as any).jwt.verify(token);
    request.user = decoded as TokenPayload;
  } catch {
    return reply.status(401).send({
      success: false,
      error: { code: 'TOKEN_EXPIRED_OR_INVALID', message: '憑證已過期或無效，請重新整理' },
    });
  }
}

export async function storeRefreshToken(
  userId: string,
  rawToken: string,
  userAgent?: string,
  ip?: string
) {
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
      userAgent: userAgent || null,
      ip: ip || null,
    },
  });
}

export async function rotateRefreshToken(rawToken: string, userAgent?: string, ip?: string) {
  const tokenHash = hashToken(rawToken);
  const tokenRecord = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!tokenRecord) {
    throw new RefreshTokenError('REFRESH_TOKEN_NOT_FOUND');
  }

  const now = new Date();
  if (now > tokenRecord.expiresAt) {
    throw new RefreshTokenError('REFRESH_TOKEN_EXPIRED');
  }

  // 作廢舊 Token；以 revokedAt 為條件更新，同時送達的請求只有一個會成功
  const claimed = await prisma.refreshToken.updateMany({
    where: { id: tokenRecord.id, revokedAt: null },
    data: { revokedAt: now, rotatedAt: now },
  });

  if (claimed.count === 0) {
    const latest = await prisma.refreshToken.findUnique({ where: { id: tokenRecord.id } });
    const justRotated =
      latest?.rotatedAt && now.getTime() - latest.rotatedAt.getTime() <= ROTATION_GRACE_MS;

    if (!justRotated) {
      // 異常重放！可能遭受 Token 竊取，撤銷該用戶所有 Token。
      // 一併清除 rotatedAt，避免剛換發過的權杖仍可利用寬限期
      await prisma.refreshToken.updateMany({
        where: {
          userId: tokenRecord.userId,
          OR: [{ revokedAt: null }, { rotatedAt: { not: null } }],
        },
        data: { revokedAt: now, rotatedAt: null },
      });
      throw new RefreshTokenError('TOKEN_REUSED_COMPROMISED');
    }
  }

  // 產生新 Token
  const newRawToken = crypto.randomBytes(32).toString('hex');
  await storeRefreshToken(tokenRecord.userId, newRawToken, userAgent, ip);

  return {
    user: tokenRecord.user,
    newRawToken,
  };
}
