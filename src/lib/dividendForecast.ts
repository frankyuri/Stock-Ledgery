import type { DividendEvent, Holding, Quote, SplitEvent, Transaction } from '@/types/stock';
import { computeDividendStats, type DividendStats } from './dividends';
import { convert, guessCurrency, type FxRates } from './fx';

export interface HoldingDividendAnalysis {
  symbol: string;
  name: string;
  currency: string;
  shares: number;
  avgCost: number;
  currentPrice: number;
  marketValue: number;
  cost: number;
  trailing12mPerShare: number;
  estimatedAnnualIncome: number;
  currentYield: number; // %
  yieldOnCost: number; // %
  payoutFrequency: 'MONTHLY' | 'QUARTERLY' | 'SEMI_ANNUAL' | 'ANNUAL' | 'UNKNOWN';
  payoutMonths: number[]; // 1-12
  stats: DividendStats;
}

export interface MonthlyForecastItem {
  month: number; // 1-12
  monthLabel: string; // e.g. "1月", "2月"
  projectedIncome: number;
  holdings: {
    symbol: string;
    shares: number;
    amountPerShare: number;
    estimatedIncome: number;
  }[];
}

/** 合計與月份預測都已換算成 currency；items 內的金額維持各檔原幣 */
export interface PortfolioDividendOverview {
  currency: string;
  totalAnnualIncome: number;
  avgMonthlyIncome: number;
  totalMarketValue: number;
  totalCost: number;
  weightedCurrentYield: number;
  weightedYieldOnCost: number;
  totalHistoricalDividends: number;
  monthlyForecast: MonthlyForecastItem[];
  items: HoldingDividendAnalysis[];
}

const MONTH_LABELS = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
];

const PAYOUTS_PER_YEAR = { MONTHLY: 12, QUARTERLY: 4, SEMI_ANNUAL: 2, ANNUAL: 1 } as const;

/**
 * 依除息間隔推估配息頻率與月份。
 * 看間隔而不是數月份：同一檔季配股今年 3 月、明年 4 月除息，兩年會出現 6–9 個月份。
 */
export function detectPayoutPattern(dividends: DividendEvent[]): {
  frequency: 'MONTHLY' | 'QUARTERLY' | 'SEMI_ANNUAL' | 'ANNUAL' | 'UNKNOWN';
  months: number[];
} {
  const dates = [...new Set(dividends.map((d) => d.date))].sort();
  if (dates.length === 0) return { frequency: 'UNKNOWN', months: [] };

  // 只看最近一年多，配息政策改變（年配改季配）後才會反映現況
  const recent = dates.slice(-13);
  const latest = Date.parse(recent[recent.length - 1]);
  const window = recent.filter((d) => latest - Date.parse(d) <= 400 * 86_400_000);
  const sample = window.length >= 2 ? window : recent.slice(-3);

  let frequency: 'MONTHLY' | 'QUARTERLY' | 'SEMI_ANNUAL' | 'ANNUAL' = 'ANNUAL';
  if (sample.length >= 2) {
    const gaps = sample
      .slice(1)
      .map((d, i) => (Date.parse(d) - Date.parse(sample[i])) / 86_400_000)
      .sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)];
    if (median <= 45) frequency = 'MONTHLY';
    else if (median <= 135) frequency = 'QUARTERLY';
    else if (median <= 270) frequency = 'SEMI_ANNUAL';
  }

  const months = new Set(
    sample.slice(-PAYOUTS_PER_YEAR[frequency]).map((d) => Number(d.slice(5, 7))),
  );
  return { frequency, months: [...months].sort((a, b) => a - b) };
}

/**
 * 計算整個投資組合的股息現金流分析
 */
export function calculatePortfolioDividends(
  holdings: Holding[],
  transactions: Transaction[],
  quotesMap: Map<string, Quote>,
  dividendsMap: Map<string, DividendEvent[]>,
  base: string,
  rates: FxRates,
  splitsMap: Map<string, SplitEvent[]> = new Map(),
): PortfolioDividendOverview {
  let totalAnnualIncome = 0;
  let totalMarketValue = 0;
  let totalCost = 0;
  let totalHistoricalDividends = 0;

  const monthlyBuckets: {
    [key: number]: MonthlyForecastItem;
  } = {};

  for (let m = 1; m <= 12; m++) {
    monthlyBuckets[m] = {
      month: m,
      monthLabel: MONTH_LABELS[m - 1],
      projectedIncome: 0,
      holdings: [],
    };
  }

  const items: HoldingDividendAnalysis[] = [];

  for (const h of holdings) {
    const symbol = h.symbol;
    const q = quotesMap.get(symbol);
    const divs = dividendsMap.get(symbol) ?? [];
    const stats = computeDividendStats(symbol, transactions, divs, splitsMap.get(symbol));
    const currency = q?.currency ?? guessCurrency(symbol);
    // 沒有匯率的幣別仍列在明細，但不混進合計
    const rate = convert(1, currency, base, rates) ?? 0;

    const price = q?.price ?? h.avgCost;
    const shares = h.shares;
    const avgCost = h.avgCost;
    const marketValue = round(shares * price);
    const cost = round(shares * avgCost);

    const trailing12m = stats.trailing12mPerShare;
    const estimatedAnnual = round(trailing12m * shares);

    const currentYield = price > 0 ? round((trailing12m / price) * 100) : 0;
    const yieldOnCost = avgCost > 0 ? round((trailing12m / avgCost) * 100) : 0;

    const annualInBase = estimatedAnnual * rate;
    totalAnnualIncome += annualInBase;
    totalMarketValue += marketValue * rate;
    totalCost += cost * rate;
    totalHistoricalDividends += stats.totalIncome * rate;

    const pattern = detectPayoutPattern(divs);

    // 分攤至月份預測
    if (annualInBase > 0) {
      let activeMonths = pattern.months;
      if (activeMonths.length === 0) {
        // 若歷史無完整月份資訊，預設採季配息（3, 6, 9, 12月）
        activeMonths = [3, 6, 9, 12];
      }

      const payoutPerEvent = annualInBase / activeMonths.length;
      const amountPerShare = trailing12m / activeMonths.length;

      for (const m of activeMonths) {
        if (monthlyBuckets[m]) {
          monthlyBuckets[m].projectedIncome = round(
            monthlyBuckets[m].projectedIncome + payoutPerEvent,
          );
          monthlyBuckets[m].holdings.push({
            symbol,
            shares,
            amountPerShare: round(amountPerShare, 4),
            estimatedIncome: round(payoutPerEvent),
          });
        }
      }
    }

    items.push({
      symbol,
      name: q?.name ?? symbol,
      currency,
      shares,
      avgCost,
      currentPrice: price,
      marketValue,
      cost,
      trailing12mPerShare: trailing12m,
      estimatedAnnualIncome: estimatedAnnual,
      currentYield,
      yieldOnCost,
      payoutFrequency: pattern.frequency,
      payoutMonths: pattern.months,
      stats,
    });
  }

  // 排序持股：預估年配息由大到小
  items.sort((a, b) => b.estimatedAnnualIncome - a.estimatedAnnualIncome);

  const monthlyForecast = Object.values(monthlyBuckets);

  const weightedCurrentYield =
    totalMarketValue > 0
      ? round((totalAnnualIncome / totalMarketValue) * 100)
      : 0;

  const weightedYieldOnCost =
    totalCost > 0 ? round((totalAnnualIncome / totalCost) * 100) : 0;

  return {
    currency: base,
    totalAnnualIncome: round(totalAnnualIncome),
    avgMonthlyIncome: round(totalAnnualIncome / 12),
    totalMarketValue: round(totalMarketValue),
    totalCost: round(totalCost),
    weightedCurrentYield,
    weightedYieldOnCost,
    totalHistoricalDividends: round(totalHistoricalDividends),
    monthlyForecast,
    items,
  };
}

function round(n: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}
