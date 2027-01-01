import type { Prisma, Transaction } from '@prisma/client';
import { prisma } from '../plugins/prisma.js';
import type { TransactionInput } from '../schemas/transaction.js';
import type { LedgerReplay, OversoldSell, TransactionData } from './accounting.js';

type Tx = Prisma.TransactionClient;

/** API 回傳與帳本計算共用的交易格式 */
export type SerializedTransaction = Required<Omit<TransactionData, 'createdAt'>> & {
  createdAt: string;
};

export function serializeTxn(t: Transaction): SerializedTransaction {
  return {
    id: t.id,
    clientId: t.clientId,
    symbol: t.symbol,
    type: t.type,
    shares: Number(t.shares),
    price: Number(t.price),
    fee: Number(t.fee),
    tax: Number(t.tax),
    fxRate: t.fxRate != null ? Number(t.fxRate) : null,
    account: t.account,
    tradedAt: t.tradedAt,
    note: t.note,
    realizedGainLoss: t.realizedGainLoss != null ? Number(t.realizedGainLoss) : null,
    createdAt: t.createdAt.toISOString(),
  };
}

/**
 * 在鎖定該使用者帳本的資料庫交易中執行。
 * 同一使用者的寫入會排隊，避免兩筆同時送出的賣出都通過超賣檢查。
 */
export async function withLedgerLock<T>(
  userId: string,
  fn: (tx: Tx) => Promise<T>
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${userId}::uuid FOR NO KEY UPDATE`;
      return fn(tx);
    },
    { maxWait: 10_000, timeout: 60_000 }
  );
}

/** 依輸入順序載入使用者的全部交易 */
export async function loadLedger(
  userId: string,
  client: Tx | typeof prisma = prisma
): Promise<SerializedTransaction[]> {
  const rows = await client.transaction.findMany({
    where: { userId },
    orderBy: [{ tradedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(serializeTxn);
}

/**
 * 產生 count 個嚴格遞增、且晚於既有交易的 createdAt，讓同日交易的輸入順序得以保存。
 * （同一個資料庫交易內的 now() 會是相同時間，不能依賴預設值）
 */
export function allocateCreatedAt(
  existing: readonly { createdAt: string }[],
  count: number,
  now = Date.now()
): Date[] {
  const latest = existing.reduce((max, t) => Math.max(max, Date.parse(t.createdAt)), 0);
  const start = Math.max(now - count + 1, latest + 1);
  return Array.from({ length: count }, (_, i) => new Date(start + i));
}

/** 只更新已實現損益確實有變動的既有交易 */
export async function writeRealizedChanges(
  tx: Tx,
  before: readonly TransactionData[],
  replay: LedgerReplay,
  symbols: ReadonlySet<string>
): Promise<void> {
  const stored = new Map(before.map((t) => [t.id, t.realizedGainLoss ?? null]));
  for (const t of replay.transactions) {
    if (!symbols.has(t.symbol) || !stored.has(t.id)) continue;
    const next = t.realizedGainLoss ?? null;
    if (stored.get(t.id) === next) continue;
    await tx.transaction.update({ where: { id: t.id }, data: { realizedGainLoss: next } });
  }
}

/** TransactionInput 轉成資料庫欄位 */
export function toRow(userId: string, input: TransactionInput) {
  return {
    userId,
    clientId: input.clientId,
    symbol: input.symbol,
    type: input.type,
    shares: input.shares,
    price: input.price,
    fee: input.fee,
    tax: input.tax,
    fxRate: input.fxRate,
    account: input.account,
    tradedAt: input.tradedAt,
    note: input.note,
  };
}

/** 帳本規則不允許的操作，由路由轉成 422 回應 */
export class SellExceedsHoldingError extends Error {
  readonly code = 'SELL_EXCEEDS_HOLDING';
  readonly details: Record<string, unknown>;

  constructor(cause: OversoldSell, subjectId?: string) {
    super(describeOversold(cause, subjectId));
    this.details = {
      symbol: cause.symbol,
      available: cause.available,
      requested: cause.requested,
      tradedAt: cause.tradedAt,
    };
  }
}

/** subjectId 為使用者正在操作的那筆交易；若超賣的是別筆，訊息需說明是受到牽連 */
export function describeOversold(cause: OversoldSell, subjectId?: string): string {
  return cause.id === subjectId
    ? `賣出股數（${cause.requested}）超過目前持有股數（${cause.available}）`
    : `此變更會使 ${cause.tradedAt} 賣出 ${cause.symbol} 的 ${cause.requested} 股超過當時持有股數（${cause.available}）`;
}
