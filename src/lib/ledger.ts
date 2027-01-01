import type { Holding, Transaction } from '@/types/stock';

/**
 * 帳本引擎：所有持股、均價、已實現損益都由交易紀錄重播得出。
 * 後端 server/src/services/accounting.ts 採用同一套規則，改這裡時兩邊要一起改。
 *
 * 同一天、同一檔的處理順序：
 *  1. 分割（開盤前生效）  2. 配股  3. 買賣，依建立時間
 *  賣出若超過當下持股，會延到當天其他買進之後再處理；仍不足才算賣超。
 */

const EPS = 1e-6;

export interface OversoldEntry {
  id: string;
  symbol: string;
  tradedAt: string;
  requested: number;
  available: number;
}

export interface LedgerResult {
  holdings: Holding[];
  /** 與輸入同順序，SELL 帶有重算後的 realizedGainLoss */
  transactions: Transaction[];
  oversold: OversoldEntry[];
}

interface Position {
  shares: number;
  cost: number;
  /** 以買進當日匯率換算的 TWD 成本；null 代表有批次沒記匯率 */
  costTwd: number | null;
}

export function roundTo(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * f) / f;
}

function phase(t: Transaction): number {
  if (t.type === 'SPLIT') return 0;
  if (t.type === 'STOCK_DIVIDEND') return 1;
  return 2;
}

/** 由舊到新；同日依 分割 → 配股 → 建立時間 → 輸入順序 */
export function sortChronologically(transactions: Transaction[]): Transaction[] {
  return transactions
    .map((t, index) => ({ t, index }))
    .sort(
      (a, b) =>
        a.t.tradedAt.localeCompare(b.t.tradedAt) ||
        phase(a.t) - phase(b.t) ||
        (a.t.createdAt && b.t.createdAt
          ? a.t.createdAt.localeCompare(b.t.createdAt)
          : 0) ||
        a.index - b.index,
    )
    .map((x) => x.t);
}

/** 由新到舊，給畫面與儲存使用 */
export function sortNewestFirst(transactions: Transaction[]): Transaction[] {
  return sortChronologically(transactions).reverse();
}

export function replayLedger(transactions: Transaction[]): LedgerResult {
  const positions = new Map<string, Position>();
  const realized = new Map<Transaction, number>();
  const oversold: OversoldEntry[] = [];

  const sell = (t: Transaction) => {
    const pos = positions.get(t.symbol);
    const available = pos?.shares ?? 0;
    if (t.shares > available + EPS) {
      oversold.push({
        id: t.id,
        symbol: t.symbol,
        tradedAt: t.tradedAt,
        requested: t.shares,
        available,
      });
    }
    if (!pos) {
      realized.set(t, 0);
      return;
    }
    const avg = pos.cost / pos.shares;
    const filled = Math.min(t.shares, available);
    realized.set(t, roundTo((t.price - avg) * filled - t.fee - (t.tax ?? 0), 4));
    const left = pos.shares - filled;
    if (left <= EPS) {
      positions.delete(t.symbol);
      return;
    }
    const ratio = left / pos.shares;
    positions.set(t.symbol, {
      shares: left,
      cost: pos.cost * ratio,
      costTwd: pos.costTwd == null ? null : pos.costTwd * ratio,
    });
  };

  const apply = (t: Transaction) => {
    const pos = positions.get(t.symbol);
    switch (t.type) {
      case 'BUY': {
        const cost = t.shares * t.price + t.fee + (t.tax ?? 0);
        const costTwd = t.fxRate ? cost * t.fxRate : null;
        positions.set(t.symbol, {
          shares: (pos?.shares ?? 0) + t.shares,
          cost: (pos?.cost ?? 0) + cost,
          costTwd:
            costTwd == null || (pos && pos.costTwd == null)
              ? null
              : (pos?.costTwd ?? 0) + costTwd,
        });
        break;
      }
      case 'STOCK_DIVIDEND':
        // 除權日後賣光的人，之後仍會收到配股，所以沒有部位也要入帳（零成本）
        positions.set(t.symbol, {
          shares: (pos?.shares ?? 0) + t.shares,
          cost: pos?.cost ?? 0,
          costTwd: pos ? pos.costTwd : 0,
        });
        break;
      case 'SPLIT':
        if (pos) positions.set(t.symbol, { ...pos, shares: pos.shares * t.shares });
        break;
      case 'SELL':
        sell(t);
        break;
      case 'DIVIDEND':
        break;
    }
  };

  const sorted = sortChronologically(transactions);
  for (let i = 0; i < sorted.length; ) {
    const day = sorted[i].tradedAt;
    const postponed: Transaction[] = [];
    for (; i < sorted.length && sorted[i].tradedAt === day; i += 1) {
      const t = sorted[i];
      const available = positions.get(t.symbol)?.shares ?? 0;
      if (t.type === 'SELL' && t.shares > available + EPS) postponed.push(t);
      else apply(t);
    }
    postponed.forEach(sell);
  }

  const holdings = Array.from(positions, ([symbol, p]): Holding => {
    const base: Holding = {
      symbol,
      shares: roundTo(p.shares, 8),
      avgCost: roundTo(p.cost / p.shares, 6),
    };
    return p.costTwd != null && p.cost > 0
      ? { ...base, avgFxRate: roundTo(p.costTwd / p.cost, 6) }
      : base;
  });

  return {
    holdings,
    transactions: transactions.map((t) => {
      if (t.type === 'SELL') return { ...t, realizedGainLoss: realized.get(t) ?? 0 };
      if (t.realizedGainLoss === undefined) return t;
      return { ...t, realizedGainLoss: undefined };
    }),
    oversold,
  };
}

export function reconcileHoldings(transactions: Transaction[]): Holding[] {
  return replayLedger(transactions).holdings;
}

export function recalculateAllRealizedGains(transactions: Transaction[]): Transaction[] {
  return replayLedger(transactions).transactions;
}

/** 這筆賣出成交後的已實現損益（尚未寫入帳本時的試算） */
export function computeRealizedForSell(
  transactions: Transaction[],
  pending: Omit<Transaction, 'id' | 'realizedGainLoss'>,
): number {
  const probe: Transaction = {
    ...pending,
    id: '__pending__',
    createdAt: pending.createdAt ?? '9999-12-31T23:59:59.999Z',
  };
  const result = replayLedger([...transactions, probe]).transactions;
  return result[result.length - 1].realizedGainLoss ?? 0;
}

/** next 比 prev 多出來的賣超；原本就賣超的舊資料不重複擋 */
export function findNewOversold(prev: Transaction[], next: Transaction[]): OversoldEntry[] {
  const known = new Map(replayLedger(prev).oversold.map((o) => [o.id, o]));
  return replayLedger(next).oversold.filter((o) => {
    const before = known.get(o.id);
    return !before || o.requested - o.available > before.requested - before.available + EPS;
  });
}

/** 某日收盤後（含當日異動）的持股數 */
export function sharesHeldOn(transactions: Transaction[], symbol: string, date: string): number {
  const held = reconcileHoldings(
    transactions.filter((t) => t.symbol === symbol && t.tradedAt <= date),
  );
  return held[0]?.shares ?? 0;
}

/** 除權息前一日的持股數：除息日當天買進不參加配息 */
export function sharesHeldBefore(
  transactions: Transaction[],
  symbol: string,
  date: string,
): number {
  const held = reconcileHoldings(
    transactions.filter((t) => t.symbol === symbol && t.tradedAt < date),
  );
  return held[0]?.shares ?? 0;
}

/** 現金股利淨額（原幣） */
export function dividendNet(t: Transaction): number {
  return t.shares * t.price - t.fee - (t.tax ?? 0);
}

export interface TransactionProblem {
  ok: false;
  error: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidISODate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** 單筆欄位檢查，規則與後端一致 */
export function validateTransaction(
  t: Omit<Transaction, 'id' | 'realizedGainLoss'>,
): { ok: true } | TransactionProblem {
  const fail = (error: string): TransactionProblem => ({ ok: false, error });
  if (!t.symbol?.trim()) return fail('請填寫股票代號');
  if (t.symbol.length > 16) return fail('股票代號過長');
  if (!Number.isFinite(t.shares) || t.shares <= 0) {
    return fail(t.type === 'SPLIT' ? '分割比例需為正數' : '股數需為正數');
  }
  const needsPrice = t.type === 'BUY' || t.type === 'SELL' || t.type === 'DIVIDEND';
  if (!Number.isFinite(t.price) || t.price < 0 || (needsPrice && t.price <= 0)) {
    return fail(t.type === 'DIVIDEND' ? '每股股利需為正數' : '成交價需為正數');
  }
  if (!Number.isFinite(t.fee) || t.fee < 0) return fail('手續費不可為負數');
  if (t.tax != null && (!Number.isFinite(t.tax) || t.tax < 0)) return fail('稅額不可為負數');
  if (t.fxRate != null && (!Number.isFinite(t.fxRate) || t.fxRate <= 0)) {
    return fail('匯率需為正數');
  }
  if (!isValidISODate(t.tradedAt)) return fail('日期格式需為 YYYY-MM-DD');
  return { ok: true };
}

export const TRANSACTION_TYPE_LABEL: Record<Transaction['type'], string> = {
  BUY: '買進',
  SELL: '賣出',
  DIVIDEND: '現金股利',
  STOCK_DIVIDEND: '配股',
  SPLIT: '分割',
};
