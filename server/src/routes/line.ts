import type { FastifyInstance, FastifyPluginOptions, FastifyReply } from 'fastify';
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../plugins/prisma.js';
import { authenticate, startSession } from '../middlewares/auth.js';
import { config } from '../config/env.js';
import { describeIssues, symbolSchema } from '../schemas/common.js';
import {
  NONCE_COOKIE,
  OAUTH_TTL_SECONDS,
  TICKET_COOKIE,
  consumeState,
  createLineTicket,
  fetchLineProfile,
  isLineLoginConfigured,
  nonceCookie,
  peekMode,
  startLineOAuth,
  ticketCookie,
  type LineProfile,
  type OAuthMode,
} from '../services/lineOAuth.js';
import { verifyLineSignature } from '../services/lineSignature.js';
import { dispatchNotification, sendDailySummaryTo } from '../services/notifications.js';
import { WebhookUrlError, assertWebhookUrl } from '../services/webhook.js';

const prefsSchema = z.object({
  priceAlert: z.boolean().optional(),
  dailySummary: z.boolean().optional(),
  tradeConfirm: z.boolean().optional(),
  webhookUrl: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v === undefined ? undefined : v || null)),
});

const alertSchema = z.object({
  symbol: symbolSchema,
  direction: z.enum(['ABOVE', 'BELOW', 'PCT_UP', 'PCT_DOWN'], '警示條件不正確'),
  threshold: z.number('必須是有效數字').positive('必須大於 0').lt(1e12, '數值過大'),
});

/** 授權流程結束後導回前端。結果代碼放在網址，LINE 身分與權杖則不會 */
function redirectToApp(reply: FastifyReply, mode: OAuthMode, errorCode: string) {
  const path =
    mode === 'bind'
      ? `/settings/line?error=${errorCode}`
      : `/login?line_error=${errorCode}`;
  return reply.redirect(`${config.FRONTEND_URL}${path}`);
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

export async function lineRoutes(
  fastify: FastifyInstance,
  _opts: FastifyPluginOptions
) {
  // 以 LINE 登入或註冊（公開；瀏覽器直接開啟此網址）
  fastify.get(
    '/oauth/login',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      if (!isLineLoginConfigured()) return redirectToApp(reply, 'login', 'not_configured');

      const { authorizeUrl, nonce } = await startLineOAuth('login');
      reply.setCookie(NONCE_COOKIE, nonce, { ...nonceCookie, maxAge: OAUTH_TTL_SECONDS });
      return reply.redirect(authorizeUrl);
    }
  );

  // 已登入的使用者綁定 LINE（需 Bearer；回傳授權網址由前端導頁）
  fastify.get('/oauth/start', { preHandler: [authenticate] }, async (request, reply) => {
    const userId = request.user.userId;

    if (isLineLoginConfigured()) {
      const { authorizeUrl, nonce } = await startLineOAuth('bind', userId);
      reply.setCookie(NONCE_COOKIE, nonce, { ...nonceCookie, maxAge: OAUTH_TTL_SECONDS });
      return reply.send({ success: true, data: { authorizeUrl, mock: false } });
    }

    if (config.NODE_ENV === 'production') {
      return reply.status(503).send({
        success: false,
        error: { code: 'LINE_NOT_CONFIGURED', message: '伺服器尚未設定 LINE 登入，暫時無法綁定' },
      });
    }

    // 本機開發未設定 LINE 時，直接模擬綁定方便驗證
    const mock = {
      lineUserId: 'U_MOCK_' + crypto.randomBytes(4).toString('hex').toUpperCase(),
      lineDisplayName: 'LINE 測試用戶 (Dev Mock)',
    };
    await prisma.lineBinding.upsert({
      where: { userId },
      create: { userId, ...mock },
      update: mock,
    });
    return reply.send({
      success: true,
      data: {
        authorizeUrl: `${config.FRONTEND_URL}/settings/line?bound=1&mock=true`,
        mock: true,
      },
    });
  });

  // LINE OAuth 回呼（登入與綁定共用）
  fastify.get('/oauth/callback', async (request, reply) => {
    const { code, state } = request.query as { code?: string; state?: string };
    const mode = peekMode(state);

    const session = await consumeState(state, request.cookies[NONCE_COOKIE]);
    reply.clearCookie(NONCE_COOKIE, nonceCookie);
    if (!session) return redirectToApp(reply, mode, 'state_expired');
    if (!code) return redirectToApp(reply, mode, 'auth_denied');

    let profile: LineProfile;
    try {
      profile = await fetchLineProfile(code);
    } catch (err: any) {
      request.log.error({ detail: err?.response?.data ?? err.message }, 'LINE 授權碼交換失敗');
      return redirectToApp(reply, mode, 'token_exchange_failed');
    }

    if (session.mode === 'bind') {
      const userId = session.userId!;
      try {
        await prisma.lineBinding.upsert({
          where: { userId },
          create: { userId, ...profile },
          update: { ...profile, boundAt: new Date() },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        return redirectToApp(reply, mode, 'line_already_bound');
      }
      return reply.redirect(`${config.FRONTEND_URL}/settings/line?bound=1`);
    }

    const binding = await prisma.lineBinding.findUnique({
      where: { lineUserId: profile.lineUserId },
      include: { user: true },
    });
    if (binding) {
      // Access Token 不放進網址；前端以 POST /auth/refresh 換取
      await startSession(request, reply, binding.user);
      return reply.redirect(`${config.FRONTEND_URL}/login?line=success`);
    }

    // 尚無帳號：由使用者選擇註冊，或登入既有帳號後綁定
    reply.setCookie(TICKET_COOKIE, await createLineTicket(profile), {
      ...ticketCookie,
      maxAge: OAUTH_TTL_SECONDS,
    });
    return reply.redirect(`${config.FRONTEND_URL}/register?line=new`);
  });

  // 解除 LINE 綁定
  fastify.delete('/binding', { preHandler: [authenticate] }, async (request, reply) => {
    const userId = request.user.userId;
    await prisma.lineBinding.deleteMany({ where: { userId } });
    return reply.status(204).send();
  });

  // 取得通知偏好
  fastify.get('/prefs', { preHandler: [authenticate] }, async (request, reply) => {
    const userId = request.user.userId;
    const prefs = await prisma.linePreference.findUnique({ where: { userId } });
    return reply.send({
      success: true,
      data: prefs || {
        priceAlert: true,
        dailySummary: true,
        tradeConfirm: true,
        webhookUrl: null,
      },
    });
  });

  // 更新通知偏好（含 Discord / Telegram Webhook URL）；只更新有傳入的欄位
  fastify.put('/prefs', { preHandler: [authenticate] }, async (request, reply) => {
    const userId = request.user.userId;
    const parsed = prefsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `通知設定格式不正確（${describeIssues(parsed.error)}）`,
        },
      });
    }
    const input = parsed.data;

    if (input.webhookUrl) {
      // 網址沒有變動就不重新檢查，避免對方 DNS 暫時異常時連開關都無法儲存
      const current = await prisma.linePreference.findUnique({ where: { userId } });
      if (current?.webhookUrl !== input.webhookUrl) {
        try {
          await assertWebhookUrl(input.webhookUrl);
        } catch (err) {
          if (!(err instanceof WebhookUrlError)) throw err;
          return reply.status(422).send({
            success: false,
            error: { code: 'WEBHOOK_URL_INVALID', message: err.message },
          });
        }
      }
    }

    const updated = await prisma.linePreference.upsert({
      where: { userId },
      create: { userId, ...input },
      update: input,
    });

    return reply.send({ success: true, data: updated });
  });

  // 發送測試推播訊息（同時支援 LINE 與 Webhook）
  fastify.post('/test', { preHandler: [authenticate] }, async (request, reply) => {
    const userId = request.user.userId;
    const [binding, prefs, user] = await Promise.all([
      prisma.lineBinding.findUnique({ where: { userId } }),
      prisma.linePreference.findUnique({ where: { userId } }),
      prisma.user.findUnique({ where: { id: userId } }),
    ]);

    if (!binding?.lineUserId && !prefs?.webhookUrl) {
      return reply.status(400).send({
        success: false,
        error: { code: 'NOT_CONFIGURED', message: '尚未綁定 LINE 帳號或填寫 Webhook URL' },
      });
    }

    const title = `🔔【Stocktify 系統推播測試】`;
    const text = `您好，${user?.name || '投資朋友'}！您的推播管道已配置成功，將於每日收盤後自動為您推播資產損益日報與價格警示！`;

    const res = await dispatchNotification({
      userId,
      userName: user?.name || '用戶',
      title,
      text,
      kind: 'test_push',
      lineUserId: binding?.lineUserId,
      webhookUrl: prefs?.webhookUrl,
    });

    return reply.send({
      success: res.success,
      data: {
        message: res.success ? '測試訊息已成功送達' : `發送失敗：${res.error}`,
      },
    });
  });

  // 手動立即觸發收盤日報推播（只推播給呼叫者本人）
  fastify.post('/trigger-daily', { preHandler: [authenticate] }, async (request, reply) => {
    const result = await sendDailySummaryTo(request.user.userId);
    switch (result.status) {
      case 'not_configured':
        return reply.status(400).send({
          success: false,
          error: { code: 'NOT_CONFIGURED', message: '尚未綁定 LINE 帳號或填寫 Webhook URL' },
        });
      case 'no_holdings':
        return reply.status(400).send({
          success: false,
          error: { code: 'NO_HOLDINGS', message: '目前沒有持股，無法產生收盤日報' },
        });
      case 'failed':
        return reply.status(502).send({
          success: false,
          error: { code: 'PUSH_FAILED', message: `推播失敗：${result.error ?? '未知錯誤'}` },
        });
      default:
        return reply.send({
          success: true,
          data: { message: '已將收盤日報推播至您的通知管道' },
        });
    }
  });

  // 取得個人價格警示列表
  fastify.get('/alerts', { preHandler: [authenticate] }, async (request, reply) => {
    const userId = request.user.userId;
    const alerts = await prisma.priceAlert.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return reply.send({ success: true, data: alerts });
  });

  // 建立價格警示
  fastify.post('/alerts', { preHandler: [authenticate] }, async (request, reply) => {
    const userId = request.user.userId;
    const parsed = alertSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(422).send({
        success: false,
        error: {
          code: 'INVALID_INPUT',
          message: `價格警示欄位不正確（${describeIssues(parsed.error)}）`,
        },
      });
    }

    const alert = await prisma.priceAlert.create({
      data: { userId, ...parsed.data, isActive: true },
    });

    return reply.status(201).send({ success: true, data: alert });
  });

  // 刪除價格警示
  fastify.delete('/alerts/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const userId = request.user.userId;
    const { id } = request.params as { id: string };

    if (z.uuid().safeParse(id).success) {
      await prisma.priceAlert.deleteMany({
        where: { id, userId },
      });
    }

    return reply.status(204).send();
  });

  // LINE Webhook 接收點：獨立註冊，讓 body 保持原始位元組供簽章驗證
  await fastify.register(async (webhook) => {
    webhook.removeAllContentTypeParsers();
    webhook.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body)
    );

    webhook.post('/webhook', async (request, reply) => {
      const signature = request.headers['x-line-signature'];
      const channelSecret = config.LINE_MESSAGING_CHANNEL_SECRET || config.LINE_CHANNEL_SECRET;

      if (signature && !channelSecret) {
        return reply.status(503).send({
          success: false,
          error: { code: 'LINE_NOT_CONFIGURED', message: '伺服器尚未設定 LINE channel secret' },
        });
      }

      const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      if (!verifyLineSignature(rawBody, signature, channelSecret)) {
        return reply.status(401).send({
          success: false,
          error: { code: 'INVALID_SIGNATURE', message: '簽章缺少或不正確' },
        });
      }

      return reply.send({ status: 'ok' });
    });
  });
}
