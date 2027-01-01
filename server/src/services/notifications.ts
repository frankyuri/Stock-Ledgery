import axios from 'axios';
import { prisma } from '../plugins/prisma.js';
import { config } from '../config/env.js';
import { replayLedger, type Holding, type TransactionType } from './accounting.js';
import { buildDailySummaryText } from './dailySummary.js';
import { serializeTxn, type SerializedTransaction } from './ledger.js';
import { fetchQuotes, getExchangeRates } from './market.js';
import { postWebhook } from './webhook.js';

export type NotificationKind = 'daily_summary' | 'price_alert' | 'trade_confirm' | 'test_push';

/**
 * 統一發送通知至 LINE 與自訂 Webhook (Discord / Telegram)
 */
export async function dispatchNotification(params: {
  userId: string;
  userName: string;
  title: string;
  text: string;
  kind: NotificationKind;
  lineUserId?: string | null;
  webhookUrl?: string | null;
}) {
  const { userId, title, text, kind, lineUserId, webhookUrl } = params;
  let sentAny = false;
  let lastError: string | null = null;

  // 1. 發送至 LINE (若已綁定)
  if (lineUserId) {
    const linePayload = {
      to: lineUserId,
      messages: [{ type: 'text', text: `${title}\n${text}` }],
    };

    if (config.LINE_CHANNEL_ACCESS_TOKEN && !lineUserId.startsWith('U_MOCK_')) {
      try {
        await axios.post('https://api.line.me/v2/bot/message/push', linePayload, {
          timeout: 10_000,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.LINE_CHANNEL_ACCESS_TOKEN}`,
          },
        });
        sentAny = true;
      } catch (err: any) {
        lastError = err?.response?.data?.message || err.message;
        console.error(`[Push to LINE failed for ${userId}]:`, lastError);
      }
    } else if (config.NODE_ENV === 'production') {
      // 正式環境沒有推播權杖就是沒送出，不可回報成功
      lastError = '伺服器尚未設定 LINE 推播權杖';
    } else {
      // 模擬環境
      sentAny = true;
    }

    await prisma.notificationLog.create({
      data: {
        userId,
        channel: 'LINE',
        kind,
        payload: linePayload,
        status: sentAny ? 'SENT' : 'FAILED',
        error: lastError,
      },
    });
  }

  // 2. 發送至 Webhook (Discord / Telegram / Slack)
  if (webhookUrl) {
    let webhookError: string | null = null;
    try {
      const payload = webhookUrl.includes('discord.com/api/webhooks')
        ? {
            // Discord Webhook Rich Embed
            embeds: [
              {
                title,
                description: text,
                color: kind === 'price_alert' ? 0xf59e0b : 0x0a84ff,
                timestamp: new Date().toISOString(),
                footer: { text: 'Stocktify 智能資產助手' },
              },
            ],
          }
        : // 通用 Webhook / Slack / Telegram Bot Webhook
          { text: `**${title}**\n${text}` };
      await postWebhook(webhookUrl, payload);
      sentAny = true;
    } catch (err: any) {
      webhookError = err.message;
      lastError = webhookError;
      console.error(`[Push to Webhook failed for ${userId}]:`, webhookError);
    }

    await prisma.notificationLog.create({
      data: {
        userId,
        channel: 'WEBHOOK',
        kind,
        payload: { webhookUrl, title, text },
        status: webhookError ? 'FAILED' : 'SENT',
        error: webhookError,
      },
    });
  }

  return { success: sentAny, error: lastError };
}

/** 取得使用者的推播管道；兩個管道都沒有設定時回傳 null */
async function loadChannels(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { lineBinding: true, linePrefs: true },
  });
  if (!user) return null;

  const lineUserId = user.lineBinding?.lineUserId ?? null;
  const webhookUrl = user.linePrefs?.webhookUrl ?? null;
  if (!lineUserId && !webhookUrl) return null;
  return { user, lineUserId, webhookUrl };
}

// ---------------------------------------------------------------------------
// 收盤日報
// ---------------------------------------------------------------------------

async function sendSummary(
  channels: NonNullable<Awaited<ReturnType<typeof loadChannels>>>,
  holdings: Holding[],
  quotes: Awaited<ReturnType<typeof fetchQuotes>>['quotes'],
  rates: Record<string, number>
) {
  const { user, lineUserId, webhookUrl } = channels;
  return dispatchNotification({
    userId: user.id,
    userName: user.name,
    title: `📊【Stocktify 收盤資產報告】`,
    text: buildDailySummaryText({
      userName: user.name,
      holdings,
      quotes: new Map(quotes.map((q) => [q.symbol, q])),
      rates,
    }),
    kind: 'daily_summary',
    lineUserId,
    webhookUrl,
  });
}

async function loadHoldings(userId: string): Promise<Holding[]> {
  const rows = await prisma.transaction.findMany({
    where: { userId },
    orderBy: [{ tradedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return replayLedger(rows.map(serializeTxn)).holdings;
}

/**
 * 排程用：推播給所有開啟「收盤日報」的使用者
 */
export async function sendDailySummaries(): Promise<void> {
  console.log('[Job] Starting Daily Summary Push...');
  const users = await prisma.user.findMany({
    where: { linePrefs: { dailySummary: true } },
    select: { id: true },
  });

  // 1. 先計算每位目標用戶的持股
  const tasks: Array<{
    channels: NonNullable<Awaited<ReturnType<typeof loadChannels>>>;
    holdings: Holding[];
  }> = [];
  for (const { id } of users) {
    const channels = await loadChannels(id);
    if (!channels) continue;
    const holdings = await loadHoldings(id);
    if (holdings.length > 0) tasks.push({ channels, holdings });
  }
  if (tasks.length === 0) return;

  // 2. 批次一次性抓取所有持股行情與匯率，共用快取
  const symbols = new Set(tasks.flatMap((t) => t.holdings.map((h) => h.symbol)));
  const [{ quotes }, rates] = await Promise.all([
    fetchQuotes(Array.from(symbols)),
    getExchangeRates(),
  ]);

  // 3. 依序派送；單一使用者失敗不影響其他人
  for (const { channels, holdings } of tasks) {
    try {
      await sendSummary(channels, holdings, quotes, rates);
    } catch (err) {
      console.error(`[Daily summary failed for ${channels.user.id}]:`, (err as Error).message);
    }
  }
}

export type SummaryResult =
  | { status: 'sent' }
  | { status: 'not_configured' }
  | { status: 'no_holdings' }
  | { status: 'failed'; error: string | null };

/**
 * 手動觸發用：只推播給指定的使用者（不受「收盤日報」開關影響，因為是本人主動要求）
 */
export async function sendDailySummaryTo(userId: string): Promise<SummaryResult> {
  const channels = await loadChannels(userId);
  if (!channels) return { status: 'not_configured' };

  const holdings = await loadHoldings(userId);
  if (holdings.length === 0) return { status: 'no_holdings' };

  const [{ quotes }, rates] = await Promise.all([
    fetchQuotes(holdings.map((h) => h.symbol)),
    getExchangeRates(),
  ]);
  const result = await sendSummary(channels, holdings, quotes, rates);
  return result.success ? { status: 'sent' } : { status: 'failed', error: result.error };
}

// ---------------------------------------------------------------------------
// 成交確認
// ---------------------------------------------------------------------------

const TYPE_LABEL: Record<TransactionType, string> = {
  BUY: '買進',
  SELL: '賣出',
  DIVIDEND: '現金股利',
  STOCK_DIVIDEND: '股票股利',
  SPLIT: '股票分割',
};

export function buildTradeConfirmText(trades: readonly SerializedTransaction[]): string {
  if (trades.length > 1) {
    const symbols = Array.from(new Set(trades.map((t) => t.symbol)));
    const shown = symbols.slice(0, 10).join('、');
    return (
      `已匯入 ${trades.length} 筆交易\n` +
      `標的：${shown}${symbols.length > 10 ? ` 等 ${symbols.length} 檔` : ''}`
    );
  }

  const [t] = trades;
  const lines = [`標的：${t.symbol}`, `類型：${TYPE_LABEL[t.type]}`, `日期：${t.tradedAt}`];
  if (t.type === 'SPLIT') {
    lines.push(`比例：每 1 股換 ${t.shares} 股`);
  } else {
    lines.push(`股數：${t.shares.toLocaleString('en-US', { maximumFractionDigits: 8 })}`);
  }
  if (t.price > 0) {
    lines.push(`${t.type === 'DIVIDEND' ? '每股股利' : '價格'}：${t.price}`);
  }
  if (t.fee > 0) lines.push(`手續費：${t.fee}`);
  if (t.tax > 0) lines.push(`稅額：${t.tax}`);
  if (t.realizedGainLoss != null) {
    lines.push(`已實現損益：${t.realizedGainLoss >= 0 ? '+' : ''}${t.realizedGainLoss}`);
  }
  return lines.join('\n');
}

/**
 * 在背景推播成交確認。不回傳 Promise：呼叫端不應等待，任何失敗也不得影響交易寫入。
 */
export function notifyTradesCreated(
  userId: string,
  trades: readonly SerializedTransaction[]
): void {
  void (async () => {
    const channels = await loadChannels(userId);
    if (!channels || channels.user.linePrefs?.tradeConfirm === false) return;
    await dispatchNotification({
      userId,
      userName: channels.user.name,
      title: `✅【Stocktify 交易已記錄】`,
      text: buildTradeConfirmText(trades),
      kind: 'trade_confirm',
      lineUserId: channels.lineUserId,
      webhookUrl: channels.webhookUrl,
    });
  })().catch((err) => {
    console.error(`[Trade confirm failed for ${userId}]:`, (err as Error).message);
  });
}

// ---------------------------------------------------------------------------
// 價格警示
// ---------------------------------------------------------------------------

/**
 * 執行盤中價格警示巡檢
 */
export async function checkPriceAlerts(): Promise<void> {
  const activeAlerts = await prisma.priceAlert.findMany({
    where: {
      isActive: true,
      // 使用者關閉「價格警示」時不檢查也不停用，重新開啟後即可繼續運作
      user: { OR: [{ linePrefs: null }, { linePrefs: { priceAlert: true } }] },
    },
    include: {
      user: {
        include: {
          lineBinding: true,
          linePrefs: true,
        },
      },
    },
  });

  if (activeAlerts.length === 0) return;

  const symbols = Array.from(new Set(activeAlerts.map((a) => a.symbol)));
  const { quotes } = await fetchQuotes(symbols);
  const quoteMap = new Map(quotes.map((q) => [q.symbol, q]));

  for (const alert of activeAlerts) {
    const q = quoteMap.get(alert.symbol);
    if (!q || !q.price) continue;

    const threshold = Number(alert.threshold);
    let triggered = false;
    let conditionDesc = '';

    if (alert.direction === 'ABOVE' && q.price >= threshold) {
      triggered = true;
      conditionDesc = `突破目標價 $${threshold}`;
    } else if (alert.direction === 'BELOW' && q.price <= threshold) {
      triggered = true;
      conditionDesc = `跌破支撐價 $${threshold}`;
    } else if (alert.direction === 'PCT_UP' && q.changePercent >= threshold) {
      triggered = true;
      conditionDesc = `當日漲幅超過 +${threshold}%`;
    } else if (alert.direction === 'PCT_DOWN' && q.changePercent <= -threshold) {
      triggered = true;
      conditionDesc = `當日跌幅超過 -${threshold}%`;
    }

    if (triggered) {
      const user = alert.user;
      const title = `🚨【Stocktify 股價警示提醒】`;
      const text =
        `標的：${alert.symbol} (${q.name || alert.symbol})\n` +
        `現價：$${q.price} (${q.changePercent >= 0 ? '+' : ''}${q.changePercent}%)\n` +
        `觸發條件：${conditionDesc}\n` +
        `觸發時間：${new Date().toLocaleTimeString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' })}\n` +
        `已自動暫停此警示，您可登入系統重新開啟。`;

      await dispatchNotification({
        userId: user.id,
        userName: user.name,
        title,
        text,
        kind: 'price_alert',
        lineUserId: user.lineBinding?.lineUserId,
        webhookUrl: user.linePrefs?.webhookUrl,
      });

      // 觸發後更新狀態避免重複推播
      await prisma.priceAlert.update({
        where: { id: alert.id },
        data: {
          isActive: false,
          lastFiredAt: new Date(),
        },
      });
    }
  }
}
