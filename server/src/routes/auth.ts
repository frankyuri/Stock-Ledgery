import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../plugins/prisma.js';
import {
  RefreshTokenError,
  authenticate,
  clearRefreshCookie,
  generateTokens,
  hashToken,
  rotateRefreshToken,
  setRefreshCookie,
  startSession,
} from '../middlewares/auth.js';
import {
  TICKET_COOKIE,
  consumeLineTicket,
  ticketCookie,
  type LineProfile,
} from '../services/lineOAuth.js';

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1),
  currency: z.string().default('TWD'),
  /** 由 LINE 登入導向註冊頁時為 true，註冊後一併綁定 */
  linkLine: z.boolean().default(false),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  /** 由 LINE 登入導回、改用既有帳號登入時為 true，登入後一併綁定 */
  linkLine: z.boolean().default(false),
});

const updateProfileSchema = z.object({
  name: z.string().optional(),
  avatarUrl: z.string().optional(),
  currency: z.string().optional(),
  taxRate: z.number().optional(),
  feeDiscount: z.number().optional(),
});

const DEFAULT_WATCHLIST = ['AAPL', 'MSFT', 'NVDA', 'TSLA', '2330.TW'];

// 每個 IP 的嘗試次數上限，防止暴力破解與大量註冊
const limitPerMinute = (max: number) => ({
  config: { rateLimit: { max, timeWindow: '1 minute' } },
});

const LINE_TICKET_EXPIRED = {
  success: false,
  error: { code: 'LINE_TICKET_EXPIRED', message: 'LINE 驗證已逾時，請重新以 LINE 登入' },
};
const LINE_ALREADY_BOUND = {
  success: false,
  error: { code: 'LINE_ALREADY_BOUND', message: '此 LINE 帳號已綁定其他使用者' },
};
const EMAIL_TAKEN = {
  success: false,
  error: { code: 'EMAIL_TAKEN', message: '此電子郵件已被註冊' },
};

/** 違反唯一性限制的欄位；不是此類錯誤時回傳 null */
function uniqueViolation(err: unknown): string | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return null;
  return String(err.meta?.target ?? '');
}

export async function authRoutes(fastify: FastifyInstance, _opts: FastifyPluginOptions) {
  // 註冊
  fastify.post('/register', limitPerMinute(10), async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: '輸入欄位格式不正確', details: parsed.error.format() },
      });
    }

    const { email, password, name, currency, linkLine } = parsed.data;
    const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (existing) {
      return reply.status(409).send(EMAIL_TAKEN);
    }

    let line: LineProfile | null = null;
    if (linkLine) {
      line = await consumeLineTicket(request.cookies[TICKET_COOKIE]);
      reply.clearCookie(TICKET_COOKIE, ticketCookie);
      if (!line) return reply.status(410).send(LINE_TICKET_EXPIRED);
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    let user;
    try {
      user = await prisma.user.create({
        data: {
          email: email.toLowerCase(),
          passwordHash,
          name,
          currency,
          watchlist: {
            create: DEFAULT_WATCHLIST.map((symbol, idx) => ({
              symbol,
              position: idx,
            })),
          },
          linePrefs: {
            create: {
              priceAlert: true,
              dailySummary: true,
              tradeConfirm: true,
            },
          },
          lineBinding: line ? { create: line } : undefined,
        },
        include: { lineBinding: true },
      });
    } catch (err) {
      const target = uniqueViolation(err);
      if (target === null) throw err;
      return reply
        .status(409)
        .send(/line_?user_?id/i.test(target) ? LINE_ALREADY_BOUND : EMAIL_TAKEN);
    }

    const accessToken = await startSession(request, reply, user);

    return reply.status(201).send({
      success: true,
      data: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          avatarUrl: user.avatarUrl,
          currency: user.currency,
          lineUserId: user.lineBinding?.lineUserId,
          lineDisplayName: user.lineBinding?.lineDisplayName,
          lineBoundAt: user.lineBinding?.boundAt,
        },
        accessToken,
      },
    });
  });

  // 登入
  fastify.post('/login', limitPerMinute(10), async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: '帳號或密碼格式錯誤' },
      });
    }

    const { email, password, linkLine } = parsed.data;
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: { lineBinding: true, linePrefs: true },
    });

    if (!user) {
      return reply.status(401).send({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: '電子郵件或密碼不正確' },
      });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      return reply.status(401).send({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: '電子郵件或密碼不正確' },
      });
    }

    let lineBinding = user.lineBinding;
    if (linkLine) {
      const line = await consumeLineTicket(request.cookies[TICKET_COOKIE]);
      reply.clearCookie(TICKET_COOKIE, ticketCookie);
      if (!line) return reply.status(410).send(LINE_TICKET_EXPIRED);
      try {
        lineBinding = await prisma.lineBinding.upsert({
          where: { userId: user.id },
          create: { userId: user.id, ...line },
          update: { ...line, boundAt: new Date() },
        });
      } catch (err) {
        if (uniqueViolation(err) === null) throw err;
        return reply.status(409).send(LINE_ALREADY_BOUND);
      }
    }

    const accessToken = await startSession(request, reply, user);

    return reply.send({
      success: true,
      data: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          avatarUrl: user.avatarUrl,
          currency: user.currency,
          lineUserId: lineBinding?.lineUserId,
          lineDisplayName: lineBinding?.lineDisplayName,
          lineBoundAt: lineBinding?.boundAt,
        },
        accessToken,
      },
    });
  });

  // 刷新權杖 (Silent Refresh)
  fastify.post('/refresh', limitPerMinute(60), async (request, reply) => {
    const rawToken = request.cookies.rt;
    if (!rawToken) {
      return reply.status(401).send({
        success: false,
        error: { code: 'MISSING_REFRESH_TOKEN', message: '未提供 Refresh Token' },
      });
    }

    try {
      const { user, newRawToken } = await rotateRefreshToken(
        rawToken,
        request.headers['user-agent'],
        request.ip
      );

      const { accessToken } = generateTokens(fastify, {
        userId: user.id,
        email: user.email,
      });

      setRefreshCookie(reply, newRawToken);

      return reply.send({
        success: true,
        data: { accessToken },
      });
    } catch (err) {
      // 資料庫暫時異常不代表 Session 失效，不可因此把使用者登出
      if (!(err instanceof RefreshTokenError)) throw err;
      clearRefreshCookie(reply);
      return reply.status(401).send({
        success: false,
        error: { code: err.code, message: 'Session 已失效，請重新登入' },
      });
    }
  });

  // 登出
  fastify.post('/logout', async (request, reply) => {
    const rawToken = request.cookies.rt;
    if (rawToken) {
      const tokenHash = hashToken(rawToken);
      await prisma.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    clearRefreshCookie(reply);
    return reply.status(204).send();
  });

  // 取得目前使用者帳戶狀態
  fastify.get('/me', { preHandler: [authenticate] }, async (request, reply) => {
    const user = await prisma.user.findUnique({
      where: { id: request.user.userId },
      include: { lineBinding: true, linePrefs: true },
    });

    if (!user) {
      return reply.status(404).send({
        success: false,
        error: { code: 'USER_NOT_FOUND', message: '使用者不存在' },
      });
    }

    return reply.send({
      success: true,
      data: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          avatarUrl: user.avatarUrl,
          currency: user.currency,
          taxRate: Number(user.taxRate),
          feeDiscount: Number(user.feeDiscount),
          lineUserId: user.lineBinding?.lineUserId,
          lineDisplayName: user.lineBinding?.lineDisplayName,
          lineBoundAt: user.lineBinding?.boundAt,
        },
        linePrefs: user.linePrefs,
      },
    });
  });

  // 更新個人設定
  fastify.patch('/me', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = updateProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: '更新參數格式錯誤' },
      });
    }

    const updated = await prisma.user.update({
      where: { id: request.user.userId },
      data: parsed.data,
    });

    return reply.send({
      success: true,
      data: {
        user: {
          id: updated.id,
          email: updated.email,
          name: updated.name,
          avatarUrl: updated.avatarUrl,
          currency: updated.currency,
          taxRate: Number(updated.taxRate),
          feeDiscount: Number(updated.feeDiscount),
        },
      },
    });
  });
}
