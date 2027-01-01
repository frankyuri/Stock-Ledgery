import type { DividendEvent, SplitEvent, Transaction } from '@/types/stock';
import { sharesHeldBefore } from './ledger';

/** 分割紀錄與市場公告日相差在這個天數內視為同一次 */
const SPLIT_MATCH_DAYS = 30;
/** 除息日到入帳日通常 2–8 週，記帳日期可能填任一天 */
const DIVIDEND_MATCH_DAYS = 75;

function daysBetween(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / 86_400_000;
}

function findSplitRecord(
  transactions: Transaction[],
  symbol: string,
  event: SplitEvent,
): Transaction | undefined {
  return transactions.find(
    (t) =>
      t.type === 'SPLIT' &&
      t.symbol === symbol &&
      Math.abs(daysBetween(event.date, t.tradedAt)) <= SPLIT_MATCH_DAYS,
  );
}

/**
 * 某日之後的累計分割倍數：市場資料（價格、股利）已還原分割，乘上它才對得上
 * 帳本當時的股數單位。
 * 分割當下有持股、卻沒有分割紀錄，代表使用者輸入的已是分割後股數，不再放大。
 */
export function splitFactorAfter(
  transactions: Transaction[],
  symbol: string,
  date: string,
  splits: SplitEvent[],
): number {
  let factor = 1;
  for (const ev of splits) {
    const record = findSplitRecord(transactions, symbol, ev);
    const effective = record?.tradedAt ?? ev.date;
    if (effective <= date) continue;
    if (record) factor *= record.shares;
    else if (sharesHeldBefore(transactions, symbol, ev.date) <= 0) factor *= ev.ratio;
  }
  return factor;
}

export interface MissingSplit {
  symbol: string;
  date: string;
  ratio: number;
  /** 分割前一日帳本上的股數 */
  sharesBefore: number;
  /** 首次買進的帳上成本與當日市價（已還原分割）的比值，接近分割倍數才代表帳本還沒調整 */
  likelyUnadjusted: boolean;
}

/**
 * 持有期間發生、帳本卻沒有紀錄的分割。
 * closeOn 提供已還原分割的收盤價，用來判斷買進價是分割前還是分割後的數字。
 */
export function findMissingSplits(
  transactions: Transaction[],
  symbol: string,
  splits: SplitEvent[],
  closeOn?: (date: string) => number | undefined,
): MissingSplit[] {
  const missing: MissingSplit[] = [];
  for (const ev of splits) {
    if (!(ev.ratio > 0) || ev.ratio === 1) continue;
    if (findSplitRecord(transactions, symbol, ev)) continue;
    const sharesBefore = sharesHeldBefore(transactions, symbol, ev.date);
    if (sharesBefore <= 0) continue;
    const trades = transactions.filter(
      (t) => t.symbol === symbol && t.tradedAt < ev.date && (t.type === 'BUY' || t.type === 'SELL'),
    );
    const ratios = trades.flatMap((t) => {
      const close = closeOn?.(t.tradedAt);
      return close ? [t.price / close] : [];
    });
    // 沒有歷史價可比對時，交給使用者判斷
    const median = ratios.sort((a, b) => a - b)[Math.floor(ratios.length / 2)];
    const likelyUnadjusted =
      median == null || Math.abs(Math.log(median / ev.ratio)) < Math.abs(Math.log(median));
    missing.push({ symbol, date: ev.date, ratio: ev.ratio, sharesBefore, likelyUnadjusted });
  }
  return missing;
}

export interface MissingDividend {
  symbol: string;
  date: string;
  /** 當時實際的每股股利 */
  amount: number;
  shares: number;
}

/** 持有期間除息、帳本卻沒有對應股利紀錄的事件 */
export function findMissingDividends(
  transactions: Transaction[],
  symbol: string,
  dividends: DividendEvent[],
  splits: SplitEvent[],
): MissingDividend[] {
  const own = transactions.filter((t) => t.symbol === symbol);
  const records = own
    .filter((t) => t.type === 'DIVIDEND')
    .sort((a, b) => a.tradedAt.localeCompare(b.tradedAt));
  const used = new Set<string>();
  const missing: MissingDividend[] = [];
  for (const ev of [...dividends].sort((a, b) => a.date.localeCompare(b.date))) {
    const shares = sharesHeldBefore(own, symbol, ev.date);
    if (shares <= 0) continue;
    const match = records.find((t) => {
      const gap = daysBetween(ev.date, t.tradedAt);
      return !used.has(t.id) && gap >= -5 && gap <= DIVIDEND_MATCH_DAYS;
    });
    if (match) {
      used.add(match.id);
      continue;
    }
    const amount = ev.amount * splitFactorAfter(own, symbol, ev.date, splits);
    missing.push({ symbol, date: ev.date, amount: Math.round(amount * 1e6) / 1e6, shares });
  }
  return missing;
}
