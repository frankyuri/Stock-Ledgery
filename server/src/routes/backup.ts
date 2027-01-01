import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { z } from 'zod';
import { prisma } from '../plugins/prisma.js';
import { authenticate } from '../middlewares/auth.js';
import { assetInputSchema } from '../schemas/asset.js';
import { describeIssues, symbolSchema } from '../schemas/common.js';
import { transactionBackupSchema } from '../schemas/transaction.js';
import { replayLedger, sortByEntryOrder } from '../services/accounting.js';
import { loadLedger, toRow, withLedgerLock } from '../services/ledger.js';

const IMPORT_BODY_LIMIT = 32 * 1024 * 1024;
const INSERT_CHUNK = 500;

const backupSchema = z.object({
  transactions: z.array(transactionBackupSchema).max(20_000, '交易最多 20,000 筆'),
  assets: z.array(assetInputSchema).max(10_000, '淨值快照最多 10,000 筆'),
  watchlist: z.array(symbolSchema).max(500, '自選清單最多 500 檔').nullish(),
  linePrefs: z
    .object({
      priceAlert: z.boolean().optional(),
      dailySummary: z.boolean().optional(),
      tradeConfirm: z.boolean().optional(),
    })
    .nullish(),
});

const assetKey = (a: { date: string; currency: string }) => `${a.date}|${a.currency}`;

export async function backupRoutes(
  fastify: FastifyInstance,
  _opts: FastifyPluginOptions
) {
  // 在解析（可能很大的）body 之前就先驗證身分
  fastify.addHook('onRequest', authenticate);

  // 匯出雲端全站備份
  fastify.get('/export', async (request, reply) => {
    const userId = request.user.userId;

    const [transactions, assets, watchlistItems, linePrefs] = await Promise.all([
      loadLedger(userId),
      prisma.assetSnapshot.findMany({ where: { userId }, orderBy: { date: 'asc' } }),
      prisma.watchlistItem.findMany({ where: { userId }, orderBy: { position: 'asc' } }),
      prisma.linePreference.findUnique({ where: { userId } }),
    ]);

    const snapshot = {
      version: 1,
      exportedAt: new Date().toISOString(),
      watchlist: watchlistItems.map((w) => w.symbol),
      transactions,
      assets: assets.map((a) => ({
        id: a.id,
        date: a.date,
        currency: a.currency,
        cash: Number(a.cash),
        securities: Number(a.securities),
        other: Number(a.other),
        note: a.note,
      })),
      linePrefs: linePrefs
        ? {
            priceAlert: linePrefs.priceAlert,
            dailySummary: linePrefs.dailySummary,
            tradeConfirm: linePrefs.tradeConfirm,
          }
        : undefined,
    };

    return reply.send({
      success: true,
      data: snapshot,
    });
  });

  // 從備份檔/前端 localStorage 匯入並覆寫至雲端資料庫。
  // 以 clientId（沒有時用備份中的 id）辨識同一筆交易，重複匯入同一份備份會得到完全相同的資料列
  fastify.post('/import', { bodyLimit: IMPORT_BODY_LIMIT }, async (request, reply) => {
    const userId = request.user.userId;
    const parsed = backupSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(422).send({
        success: false,
        error: {
          code: 'INVALID_BACKUP_FORMAT',
          message: `備份資料格式不符（${describeIssues(parsed.error)}）`,
          details: parsed.error.issues
            .slice(0, 100)
            .map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
    }
    const backup = parsed.data;
    const watchlist = backup.watchlist && Array.from(new Set(backup.watchlist));
    // 同一天同一幣別只能有一筆快照，重複時以較後面的為準
    const assets = Array.from(new Map(backup.assets.map((a) => [assetKey(a), a])).values());

    const result = await withLedgerLock(userId, async (tx) => {
      // 1. 對應既有資料列，沿用 id 與輸入時間
      const ledger = await loadLedger(userId, tx);
      const storedById = new Map(ledger.map((t) => [t.id, t]));
      const storedByClientId = new Map(
        ledger.flatMap((t) => (t.clientId ? [[t.clientId, t] as const] : []))
      );

      const usedIds = new Set<string>();
      const usedClientIds = new Set<string>();
      const rows = [];
      for (const { id: backupId, clientId: backupClientId, createdAt, ...fields } of backup.transactions) {
        const stored =
          (backupClientId && storedByClientId.get(backupClientId)) ||
          (backupId && (storedById.get(backupId) ?? storedByClientId.get(backupId))) ||
          undefined;
        const clientId = backupClientId ?? stored?.clientId ?? (stored ? null : backupId);

        if ((stored && usedIds.has(stored.id)) || (clientId && usedClientIds.has(clientId))) {
          continue; // 備份檔內重複的交易
        }
        const id = stored?.id ?? randomUUID();
        usedIds.add(id);
        if (clientId) usedClientIds.add(clientId);
        rows.push({ ...fields, id, clientId, createdAt, storedAt: stored?.createdAt });
      }

      // 2. 依輸入順序給予嚴格遞增的時間。備份沒有 createdAt 時以檔案內的順序為準，
      //    既有資料列的時間只在不違反該順序時沿用
      const now = Date.now();
      let previous = 0;
      const ordered = sortByEntryOrder(rows).map(({ storedAt, ...t }, i, all) => {
        const known = t.createdAt?.getTime() ?? (storedAt ? Date.parse(storedAt) : null);
        previous = Math.max(Math.min(known ?? now - all.length + i, now), previous + 1);
        return { ...t, createdAt: new Date(previous) };
      });

      // 3. 先算好損益再寫入，不需要事後逐筆更新
      const replay = replayLedger(ordered);
      const realized = new Map(replay.transactions.map((t) => [t.id, t.realizedGainLoss ?? null]));

      await tx.transaction.deleteMany({ where: { userId } });
      for (let i = 0; i < ordered.length; i += INSERT_CHUNK) {
        await tx.transaction.createMany({
          data: ordered.slice(i, i + INSERT_CHUNK).map((t) => ({
            ...toRow(userId, t),
            id: t.id,
            createdAt: t.createdAt,
            realizedGainLoss: realized.get(t.id) ?? null,
          })),
        });
      }

      // 4. 寫入淨值快照，同日同幣別沿用原本的 id
      const storedAssets = new Map(
        (await tx.assetSnapshot.findMany({ where: { userId } })).map((a) => [assetKey(a), a])
      );
      await tx.assetSnapshot.deleteMany({ where: { userId } });
      for (let i = 0; i < assets.length; i += INSERT_CHUNK) {
        await tx.assetSnapshot.createMany({
          data: assets.slice(i, i + INSERT_CHUNK).map((a) => {
            const stored = storedAssets.get(assetKey(a));
            return { ...a, userId, id: stored?.id, createdAt: stored?.createdAt };
          }),
        });
      }

      // 5. 寫入自選清單
      if (watchlist) {
        await tx.watchlistItem.deleteMany({ where: { userId } });
        await tx.watchlistItem.createMany({
          data: watchlist.map((symbol, position) => ({ userId, symbol, position })),
        });
      }

      // 6. 更新通知設定
      if (backup.linePrefs) {
        await tx.linePreference.upsert({
          where: { userId },
          create: { userId, ...backup.linePrefs },
          update: backup.linePrefs,
        });
      }

      return { transactions: await loadLedger(userId, tx), replay };
    });

    return reply.send({
      success: true,
      data: {
        message: '雲端同步與備份還原完成',
        importedTransactions: result.transactions.length,
        importedAssets: assets.length,
        skippedTransactions: backup.transactions.length - result.transactions.length,
        transactions: result.transactions,
        oversold: result.replay.oversold,
        holdings: result.replay.holdings,
      },
    });
  });
}
