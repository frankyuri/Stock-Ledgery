import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { z } from 'zod';
import { prisma } from '../plugins/prisma.js';
import { authenticate } from '../middlewares/auth.js';
import { describeIssues } from '../schemas/common.js';
import {
  transactionInputSchema,
  transactionPatchSchema,
  type TransactionInput,
} from '../schemas/transaction.js';
import {
  TRANSACTION_TYPES,
  findNewlyOversold,
  planBatch,
  replayLedger,
  round,
  type TransactionData,
  type TransactionType,
} from '../services/accounting.js';
import {
  SellExceedsHoldingError,
  allocateCreatedAt,
  describeOversold,
  loadLedger,
  serializeTxn,
  toRow,
  withLedgerLock,
  writeRealizedChanges,
  type SerializedTransaction,
} from '../services/ledger.js';
import { currencyOfSymbol } from '../services/currency.js';
import { fetchQuotes } from '../services/market.js';
import { notifyTradesCreated } from '../services/notifications.js';

const MAX_BATCH_ITEMS = 2000;
const BATCH_BODY_LIMIT = 8 * 1024 * 1024;
const INSERT_CHUNK = 500;

const uuidSchema = z.uuid();
const isUuid = (id: string) => uuidSchema.safeParse(id).success;

interface RejectedItem {
  index: number;
  clientId: string | null;
  code: string;
  message: string;
}

const validationError = (error: z.ZodError, message: string) => ({
  success: false,
  error: {
    code: 'VALIDATION_ERROR',
    message: `${message}（${describeIssues(error)}）`,
    details: error.format(),
  },
});

const sellExceedsHolding = (err: SellExceedsHoldingError) => ({
  success: false,
  error: { code: err.code, message: err.message, details: err.details },
});

export async function transactionRoutes(
  fastify: FastifyInstance,
  _opts: FastifyPluginOptions
) {
  // 在解析 body 之前就先驗證身分
  fastify.addHook('onRequest', authenticate);

  // 取得交易流水清單
  fastify.get('/', async (request, reply) => {
    const userId = request.user.userId;
    const query = request.query as Record<string, string | undefined>;
    const symbol = query.symbol?.toUpperCase();
    const type = query.type as TransactionType | undefined;
    const from = query.from;
    const to = query.to;

    if (type && !TRANSACTION_TYPES.includes(type)) {
      return reply.status(422).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: '交易類型不正確' },
      });
    }

    const where: any = { userId };
    if (symbol) where.symbol = symbol;
    if (type) where.type = type;
    if (from || to) {
      where.tradedAt = {};
      if (from) where.tradedAt.gte = from;
      if (to) where.tradedAt.lte = to;
    }

    const limit = query.limit ? parseInt(query.limit, 10) : undefined;
    const offset = query.offset ? parseInt(query.offset, 10) : undefined;

    const [txns, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        orderBy: [{ tradedAt: 'desc' }, { createdAt: 'desc' }],
        take: limit && limit > 0 ? limit : undefined,
        skip: offset && offset >= 0 ? offset : undefined,
      }),
      prisma.transaction.count({ where }),
    ]);

    return reply.send({
      success: true,
      data: {
        items: txns.map(serializeTxn),
        total,
        limit: limit || total,
        offset: offset || 0,
      },
    });
  });

  // 新增交易（以 clientId 保證冪等）
  fastify.post('/', async (request, reply) => {
    const userId = request.user.userId;
    const parsed = transactionInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send(validationError(parsed.error, '交易欄位格式不正確'));
    }
    const input = parsed.data;

    try {
      const result = await withLedgerLock(userId, async (tx) => {
        const ledger = await loadLedger(userId, tx);

        const existing = input.clientId && ledger.find((t) => t.clientId === input.clientId);
        if (existing) {
          return { created: false, transaction: existing, holdings: replayLedger(ledger).holdings };
        }

        const id = randomUUID();
        const [createdAt] = allocateCreatedAt(ledger, 1);
        const replay = replayLedger([...ledger, { ...input, id, createdAt }]);

        // 補登買進或股利不會讓帳本更糟，即使舊資料本來就有超賣也要放行
        if (input.type === 'SELL' || input.type === 'SPLIT') {
          const [oversold] = findNewlyOversold(replayLedger(ledger).oversold, replay.oversold);
          if (oversold) throw new SellExceedsHoldingError(oversold, id);
        }

        const created = await tx.transaction.create({
          data: {
            ...toRow(userId, input),
            id,
            createdAt,
            realizedGainLoss: realizedOf(replay.transactions, id),
          },
        });
        // 若為補登較早的交易，後續賣出的損益也會改變
        await writeRealizedChanges(tx, ledger, replay, new Set([input.symbol]));

        return { created: true, transaction: serializeTxn(created), holdings: replay.holdings };
      });

      const { created, ...data } = result;
      if (created) notifyTradesCreated(userId, [data.transaction]);
      return reply.status(created ? 201 : 200).send({ success: true, data });
    } catch (err) {
      if (err instanceof SellExceedsHoldingError) {
        return reply.status(422).send(sellExceedsHolding(err));
      }
      throw err;
    }
  });

  // 修改交易
  fastify.put('/:id', async (request, reply) => {
    const userId = request.user.userId;
    const { id } = request.params as { id: string };
    const patch = transactionPatchSchema.safeParse(request.body);
    if (!patch.success) {
      return reply.status(422).send(validationError(patch.error, '修改資料格式錯誤'));
    }

    try {
      const result = await withLedgerLock(userId, async (tx) => {
        const ledger = await loadLedger(userId, tx);
        const existing = isUuid(id) ? ledger.find((t) => t.id === id) : undefined;
        if (!existing) return null;

        // 價格規則取決於合併後的交易類型，因此合併後再完整檢查一次
        const merged = transactionInputSchema.safeParse({ ...existing, ...patch.data });
        if (!merged.success) return { invalid: merged.error };
        const input: TransactionInput = { ...merged.data, clientId: existing.clientId };

        const next = ledger.map((t) => (t.id === id ? { ...t, ...input } : t));
        const replay = replayLedger(next);
        const [oversold] = findNewlyOversold(replayLedger(ledger).oversold, replay.oversold);
        if (oversold) throw new SellExceedsHoldingError(oversold, id);

        const updated = await tx.transaction.update({
          where: { id },
          data: { ...toRow(userId, input), realizedGainLoss: realizedOf(replay.transactions, id) },
        });
        await writeRealizedChanges(
          tx,
          ledger.filter((t) => t.id !== id),
          replay,
          new Set([existing.symbol, input.symbol])
        );

        return { transaction: serializeTxn(updated), holdings: replay.holdings };
      });

      if (!result) return reply.status(404).send(notFound('找不到指定之交易紀錄'));
      if ('invalid' in result && result.invalid) {
        return reply.status(422).send(validationError(result.invalid, '修改資料格式錯誤'));
      }
      return reply.send({ success: true, data: result });
    } catch (err) {
      if (err instanceof SellExceedsHoldingError) {
        return reply.status(422).send(sellExceedsHolding(err));
      }
      throw err;
    }
  });

  // 刪除交易
  fastify.delete('/:id', async (request, reply) => {
    const userId = request.user.userId;
    const { id } = request.params as { id: string };

    try {
      const result = await withLedgerLock(userId, async (tx) => {
        const ledger = await loadLedger(userId, tx);
        const existing = isUuid(id) ? ledger.find((t) => t.id === id) : undefined;
        if (!existing) return null;

        const remaining = ledger.filter((t) => t.id !== id);
        const replay = replayLedger(remaining);
        const [oversold] = findNewlyOversold(replayLedger(ledger).oversold, replay.oversold);
        if (oversold) throw new SellExceedsHoldingError(oversold, id);

        await tx.transaction.delete({ where: { id } });
        await writeRealizedChanges(tx, remaining, replay, new Set([existing.symbol]));
        return { holdings: replay.holdings };
      });

      if (!result) return reply.status(404).send(notFound('找不到欲刪除的交易紀錄'));
      return reply.send({ success: true, data: result });
    } catch (err) {
      if (err instanceof SellExceedsHoldingError) {
        return reply.status(422).send(sellExceedsHolding(err));
      }
      throw err;
    }
  });

  // 即時持股試算 (聚合即時報價與市值損益)
  fastify.get('/holdings', async (request, reply) => {
    const baseHoldings = replayLedger(await loadLedger(request.user.userId)).holdings;

    if (baseHoldings.length === 0) {
      return reply.send({
        success: true,
        data: { holdings: [], failed: [], stale: false },
      });
    }

    const { quotes, failed, stale } = await fetchQuotes(baseHoldings.map((h) => h.symbol));
    const quoteMap = new Map(quotes.map((q) => [q.symbol, q]));

    const enriched = baseHoldings.map((h) => {
      const q = quoteMap.get(h.symbol);
      const price = q?.price ?? h.avgCost;
      const change = q?.change ?? 0;
      const changePercent = q?.changePercent ?? 0;
      const marketValue = round(h.shares * price, 2);
      const cost = round(h.shares * h.avgCost, 2);
      const gainLoss = round(marketValue - cost, 2);
      const gainLossPercent = cost > 0 ? round((gainLoss / cost) * 100, 2) : 0;

      return {
        symbol: h.symbol,
        name: q?.name ?? h.symbol,
        shares: h.shares,
        avgCost: h.avgCost,
        price,
        change,
        changePercent,
        marketValue,
        gainLoss,
        gainLossPercent,
        currency: q?.currency ?? currencyOfSymbol(h.symbol),
      };
    });

    return reply.send({
      success: true,
      data: {
        holdings: enriched,
        failed,
        stale,
      },
    });
  });

  // 批次匯入交易：逐筆驗證、逐筆拒絕，以 clientId 保證冪等
  fastify.post('/batch', { bodyLimit: BATCH_BODY_LIMIT }, async (request, reply) => {
    const userId = request.user.userId;
    const items = (request.body as { items?: unknown } | null | undefined)?.items;

    if (!Array.isArray(items) || items.length === 0) {
      return reply.status(422).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: '未提供有效交易陣列' },
      });
    }
    if (items.length > MAX_BATCH_ITEMS) {
      return reply.status(422).send({
        success: false,
        error: { code: 'BATCH_TOO_LARGE', message: `單次最多匯入 ${MAX_BATCH_ITEMS} 筆交易` },
      });
    }

    const rejected: RejectedItem[] = [];
    const valid: Array<{ index: number; input: TransactionInput }> = [];
    items.forEach((item, index) => {
      const parsed = transactionInputSchema.safeParse(item);
      if (parsed.success) {
        valid.push({ index, input: parsed.data });
        return;
      }
      const clientId = (item as { clientId?: unknown } | null)?.clientId;
      rejected.push({
        index,
        clientId: typeof clientId === 'string' ? clientId : null,
        code: 'VALIDATION_ERROR',
        message: describeIssues(parsed.error),
      });
    });

    const outcome = await withLedgerLock(userId, async (tx) => {
      const ledger = await loadLedger(userId, tx);
      const byClientId = new Map<string, SerializedTransaction>();
      for (const t of ledger) if (t.clientId) byClientId.set(t.clientId, t);

      // 已存在（或同一批內重複）的 clientId 直接略過
      const seen = new Set<string>();
      const existing: Array<{ index: number; transaction: SerializedTransaction }> = [];
      const fresh: typeof valid = [];
      let skippedCount = 0;
      for (const entry of valid) {
        const { clientId } = entry.input;
        const stored = clientId ? byClientId.get(clientId) : undefined;
        if (clientId && (stored || seen.has(clientId))) {
          skippedCount += 1;
          if (stored && !seen.has(clientId)) existing.push({ index: entry.index, transaction: stored });
        } else {
          fresh.push(entry);
        }
        if (clientId) seen.add(clientId);
      }

      const timestamps = allocateCreatedAt(ledger, fresh.length);
      const indexById = new Map<string, number>();
      const incoming: Array<TransactionInput & { id: string; createdAt: Date }> = fresh.map(
        ({ index, input }, i) => {
          const id = randomUUID();
          indexById.set(id, index);
          return { ...input, id, createdAt: timestamps[i] };
        }
      );

      const plan = planBatch(ledger, incoming);
      for (const { transaction, cause } of plan.rejected) {
        rejected.push({
          index: indexById.get(transaction.id)!,
          clientId: transaction.clientId ?? null,
          code: 'SELL_EXCEEDS_HOLDING',
          message: describeOversold(cause, transaction.id),
        });
      }

      const acceptedIds = new Set(plan.accepted.map((t) => t.id));
      const realized = new Map(plan.replay.transactions.map((t) => [t.id, t.realizedGainLoss]));
      const accepted = incoming.filter((t) => acceptedIds.has(t.id));
      const created: Array<{ index: number; transaction: SerializedTransaction }> = [];
      for (let i = 0; i < accepted.length; i += INSERT_CHUNK) {
        const rows = await tx.transaction.createManyAndReturn({
          data: accepted.slice(i, i + INSERT_CHUNK).map((t) => ({
            ...toRow(userId, t),
            id: t.id,
            createdAt: t.createdAt,
            realizedGainLoss: realized.get(t.id) ?? null,
          })),
        });
        rows.forEach((row) =>
          created.push({ index: indexById.get(row.id)!, transaction: serializeTxn(row) })
        );
      }
      await writeRealizedChanges(
        tx,
        ledger,
        plan.replay,
        new Set(accepted.map((t) => t.symbol))
      );

      return { created, existing, skippedCount, holdings: plan.replay.holdings };
    });

    if (outcome.created.length > 0) {
      notifyTradesCreated(
        userId,
        outcome.created.map((c) => c.transaction)
      );
    }

    return reply.send({
      success: true,
      data: {
        importedCount: outcome.created.length,
        skippedCount: outcome.skippedCount,
        rejected: rejected.sort((a, b) => a.index - b.index),
        transactions: [...outcome.created, ...outcome.existing]
          .sort((a, b) => a.index - b.index)
          .map((x) => x.transaction),
        holdings: outcome.holdings,
      },
    });
  });
}

const notFound = (message: string) => ({
  success: false,
  error: { code: 'TRANSACTION_NOT_FOUND', message },
});

function realizedOf(transactions: readonly TransactionData[], id: string): number | null {
  return transactions.find((t) => t.id === id)?.realizedGainLoss ?? null;
}
