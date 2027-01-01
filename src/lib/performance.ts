import type { SplitEvent, Transaction } from '@/types/stock';
import { splitFactorAfter } from './corporateActions';
import { convert, guessCurrency, type FxRates } from './fx';
import { dividendNet, sharesHeldOn } from './ledger';

export interface DatedClose {
  time: string;
  close: number;
}

/** 由舊到新的序列中，取指定日（含）之前最近的一筆 */
export function rateOnOrBefore(series: DatedClose[], date: string): number | undefined {
  let lo = 0;
  let hi = series.length - 1;
  let found: number | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].time <= date) {
      found = series[mid].close;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

export interface CashFlow {
  date: string;
  /** 負數是投入，正數是取回 */
  amount: number;
}

const YEAR_MS = 365 * 86_400_000;

/**
 * 資金加權報酬率（年化）。用二分法求解，遇到沒有實數解時回傳 null。
 */
export function xirr(flows: CashFlow[]): number | null {
  const valid = flows.filter((f) => f.amount !== 0);
  if (!valid.some((f) => f.amount > 0) || !valid.some((f) => f.amount < 0)) return null;
  const t0 = Math.min(...valid.map((f) => Date.parse(f.date)));
  const points = valid.map((f) => ({
    years: (Date.parse(f.date) - t0) / YEAR_MS,
    amount: f.amount,
  }));
  if (points.every((p) => p.years === points[0].years)) return null;
  const npv = (rate: number) =>
    points.reduce((sum, p) => sum + p.amount / Math.pow(1 + rate, p.years), 0);

  let lo = -0.9999;
  let hi = 1;
  let fLo = npv(lo);
  let fHi = npv(hi);
  while (fLo * fHi > 0 && hi < 1e6) {
    hi *= 4;
    fHi = npv(hi);
  }
  if (!Number.isFinite(fLo) || fLo * fHi > 0) return null;
  for (let i = 0; i < 200 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    const f = npv(mid);
    if (f === 0) return mid;
    if (fLo * f < 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = f;
    }
  }
  return (lo + hi) / 2;
}

export interface SymbolHistory {
  symbol: string;
  currency: string;
  /** 已還原分割 */
  closes: DatedClose[];
  splits: SplitEvent[];
}

export interface PerformancePoint {
  time: string;
  /** 當日證券市值（base 幣別） */
  value: number;
  /** 到當日為止的淨投入 */
  invested: number;
  /** 時間加權累積報酬率 %，從第一筆買進起算 */
  twr: number;
}

export interface PerformanceResult {
  points: PerformancePoint[];
  /** 累積時間加權報酬率 % */
  twr: number;
  /** 年化；期間不足一年時為 null，避免短期數字被放大 */
  twrAnnualized: number | null;
  /** 資金加權年化報酬率 %；期間不足 30 天為 null */
  xirr: number | null;
  /** 沒有歷史價、未納入計算的標的 */
  missing: string[];
  /** 帳本第一筆交易日 */
  from: string | null;
}

/** 單筆交易對投資人的現金流（原幣）；分割、配股沒有現金流 */
export function nativeCashFlow(t: Transaction): number {
  const gross = t.shares * t.price;
  const costs = t.fee + (t.tax ?? 0);
  if (t.type === 'BUY') return -(gross + costs);
  if (t.type === 'SELL') return gross - costs;
  if (t.type === 'DIVIDEND') return dividendNet(t);
  return 0;
}

/**
 * 依帳本與歷史價重建每日市值，算出時間加權（TWR）與資金加權（XIRR）報酬率。
 *
 * TWR：每日報酬 = (當日市值 + 當日取回) ÷ (前日市值 + 當日投入) − 1，再連乘，
 * 進出場金額不會影響結果。股利在入帳日計為取回，所以是含息報酬。
 */
export function buildPerformance(
  transactions: Transaction[],
  histories: SymbolHistory[],
  base: string,
  rates: FxRates,
  /** 幣別 → 對 TWD 的歷史匯率 */
  fxHistory: Map<string, DatedClose[]> = new Map(),
): PerformanceResult {
  const bySymbol = new Map(histories.filter((h) => h.closes.length > 0).map((h) => [h.symbol, h]));
  const symbols = [...new Set(transactions.map((t) => t.symbol))];
  const missing = symbols.filter((s) => !bySymbol.has(s));
  const txns = transactions.filter((t) => bySymbol.has(t.symbol));
  const empty: PerformanceResult = {
    points: [],
    twr: 0,
    twrAnnualized: null,
    xirr: null,
    missing,
    from: null,
  };
  if (txns.length === 0) return empty;

  const from = txns.reduce((min, t) => (t.tradedAt < min ? t.tradedAt : min), txns[0].tradedAt);
  const days = new Set<string>(txns.map((t) => t.tradedAt));
  for (const h of bySymbol.values()) {
    for (const c of h.closes) if (c.time >= from) days.add(c.time);
  }
  const calendar = [...days].sort();

  const twdRate = (currency: string, date: string): number =>
    currency === 'TWD'
      ? 1
      : (rateOnOrBefore(fxHistory.get(currency) ?? [], date) ??
        convert(1, currency, 'TWD', rates) ??
        0);
  const toBase = (currency: string, date: string): number => {
    if (currency === base) return 1;
    const baseTwd = twdRate(base, date);
    return baseTwd > 0 ? twdRate(currency, date) / baseTwd : 0;
  };

  // 每檔的股數與分割倍數只在有交易或分割時改變，先切成區段避免每天重算
  const tracks = [...bySymbol.values()].map((h) => {
    const own = txns.filter((t) => t.symbol === h.symbol);
    const changes = [
      ...new Set([...own.map((t) => t.tradedAt), ...h.splits.map((s) => s.date)]),
    ].sort();
    const steps = changes.map((date) => ({
      time: date,
      close:
        sharesHeldOn(own, h.symbol, date) * splitFactorAfter(own, h.symbol, date, h.splits),
    }));
    return { ...h, steps };
  });

  const flowsByDay = new Map<string, { in: number; out: number }>();
  const flows: CashFlow[] = [];
  for (const t of txns) {
    const currency = guessCurrency(t.symbol);
    const rate =
      t.fxRate && currency !== base
        ? t.fxRate / twdRate(base, t.tradedAt)
        : toBase(currency, t.tradedAt);
    const amount = nativeCashFlow(t) * rate;
    if (amount === 0) continue;
    flows.push({ date: t.tradedAt, amount });
    const day = flowsByDay.get(t.tradedAt) ?? { in: 0, out: 0 };
    if (amount < 0) day.in -= amount;
    else day.out += amount;
    flowsByDay.set(t.tradedAt, day);
  }

  const points: PerformancePoint[] = [];
  let growth = 1;
  let prevValue = 0;
  let invested = 0;
  for (const date of calendar) {
    let value = 0;
    for (const t of tracks) {
      const units = rateOnOrBefore(t.steps, date) ?? 0;
      if (units <= 0) continue;
      const close = rateOnOrBefore(t.closes, date) ?? t.closes[0].close;
      value += units * close * toBase(t.currency, date);
    }
    const flow = flowsByDay.get(date) ?? { in: 0, out: 0 };
    const start = prevValue + flow.in;
    if (start > 0) growth *= (value + flow.out) / start;
    invested += flow.in - flow.out;
    points.push({ time: date, value, invested, twr: (growth - 1) * 100 });
    prevValue = value;
  }

  const last = points[points.length - 1];
  const spanDays = (Date.parse(last.time) - Date.parse(from)) / 86_400_000;
  const money =
    spanDays >= 30 ? xirr([...flows, { date: last.time, amount: last.value }]) : null;
  return {
    points,
    twr: last.twr,
    twrAnnualized:
      spanDays >= 365 && growth > 0 ? (Math.pow(growth, 365 / spanDays) - 1) * 100 : null,
    xirr: money == null ? null : money * 100,
    missing,
    from,
  };
}
