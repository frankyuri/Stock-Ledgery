import type { DividendEvent, SplitEvent, Transaction } from '@/types/stock';
import { sharesHeldBefore } from './ledger';
import { splitFactorAfter } from './corporateActions';

export interface DividendIncomeRow {
  /** 除息日（ex-date） */
  date: string;
  /** 當時實際的每股配息金額（未因後來的分割調整） */
  amount: number;
  /** 除息日前一天收盤時的持股 */
  shares: number;
  /** = amount × shares */
  income: number;
}

export interface DividendStats {
  /** 從第一筆買入後算起，累計收到的配息 */
  totalIncome: number;
  /** 有實際領到（shares > 0）的事件數 */
  paidEventCount: number;
  /** 每筆配息明細，新→舊 */
  rows: DividendIncomeRow[];
  /** 過去 365 天每股配息加總（用來估年化） */
  trailing12mPerShare: number;
}

/**
 * 計算單一股票各除息日的個人應領金額（稅前）。
 * Yahoo 的每股配息已依後來的分割調整，要乘回分割倍數才是當年實際發放的金額。
 */
export function computeDividendStats(
  symbol: string,
  transactions: Transaction[],
  dividends: DividendEvent[],
  splits: SplitEvent[] = [],
): DividendStats {
  const txns = transactions.filter((t) => t.symbol === symbol);
  const events = [...dividends].sort((a, b) => a.date.localeCompare(b.date));

  let totalIncome = 0;
  const rowsAsc: DividendIncomeRow[] = [];
  for (const ev of events) {
    const shares = sharesHeldBefore(txns, symbol, ev.date);
    if (shares <= 0) continue;
    const amount = ev.amount * splitFactorAfter(txns, symbol, ev.date, splits);
    const income = round(amount * shares);
    totalIncome += income;
    rowsAsc.push({ date: ev.date, amount: Math.round(amount * 1e4) / 1e4, shares, income });
  }
  const paidEventCount = rowsAsc.length;

  // trailing 12m per-share：用實際發生的配息（不依賴目前持股）
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 365);
  const cutoffISO = cutoff.toISOString().slice(0, 10);
  const trailing12mPerShare =
    Math.round(
      events.filter((d) => d.date >= cutoffISO).reduce((s, d) => s + d.amount, 0) * 1e4,
    ) / 1e4;

  return {
    totalIncome: round(totalIncome),
    paidEventCount,
    rows: rowsAsc.reverse(),
    trailing12mPerShare,
  };
}

/** 給呼叫端：用「最後一個非零持股」當基準也行；這裡單純算 ttm × current shares */
export function estimateAnnualIncome(
  trailing12mPerShare: number,
  currentShares: number,
): number {
  return round(trailing12mPerShare * currentShares);
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
