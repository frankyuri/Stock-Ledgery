import type { Transaction } from '@/types/stock';
import { convert, guessCurrency, type FxRates } from './fx';
import { dividendNet } from './ledger';

export interface LedgerTotals {
  /** 賣出的已實現損益（已扣手續費與稅） */
  realized: number;
  /** 帳本記錄的現金股利淨額 */
  dividends: number;
  /** 淨投入本金：買進 − 賣出 − 股利 */
  netInvested: number;
  fees: number;
  taxes: number;
}

/**
 * 跨幣別彙總帳本。每筆以成交日匯率換算，沒記匯率的用目前匯率；
 * 完全沒有匯率的幣別略過，不把外幣數字直接加進台幣。
 */
export function ledgerTotals(
  transactions: Transaction[],
  base: string,
  rates: FxRates,
): LedgerTotals {
  const totals: LedgerTotals = {
    realized: 0,
    dividends: 0,
    netInvested: 0,
    fees: 0,
    taxes: 0,
  };
  for (const t of transactions) {
    const rate = tradeRate(t, base, rates);
    if (rate == null) continue;
    const tax = t.tax ?? 0;
    const gross = t.shares * t.price;
    totals.fees += t.fee * rate;
    totals.taxes += tax * rate;
    if (t.type === 'BUY') totals.netInvested += (gross + t.fee + tax) * rate;
    if (t.type === 'SELL') {
      totals.netInvested -= (gross - t.fee - tax) * rate;
      totals.realized += (t.realizedGainLoss ?? 0) * rate;
    }
    if (t.type === 'DIVIDEND') {
      const net = dividendNet(t) * rate;
      totals.dividends += net;
      totals.netInvested -= net;
    }
  }
  return totals;
}

/** 這筆交易的 1 單位原幣等於多少 base，優先用成交日匯率 */
export function tradeRate(t: Transaction, base: string, rates: FxRates): number | null {
  const currency = guessCurrency(t.symbol);
  if (t.fxRate && currency !== 'TWD') return convert(t.fxRate, 'TWD', base, rates);
  return convert(1, currency, base, rates);
}
