import type { Candle } from '@/types/stock';

export interface AssetCandleMap {
  [symbol: string]: Candle[];
}

export interface ReturnPoint {
  time: string;
  portfolio: number; // % cumulative return
  benchmark: number; // % cumulative return
  drawdown: number; // % drawdown (e.g. -5.2%)
}

export interface RiskMetrics {
  cumulativeReturn: number; // %
  annualizedReturn: number; // % (CAGR)
  annualizedVolatility: number; // %
  maxDrawdown: number; // % (e.g. -12.4%)
  sharpeRatio: number;
  sortinoRatio: number;
  beta: number;
  dataPointsCount: number;
  timeSeries: ReturnPoint[];
}

/**
 * 計算投資組合量化風險與報酬指標
 * @param holdingsWeights Map: symbol -> weight (0 ~ 1, sum = 1)
 * @param candleMap Map: symbol -> Candle[]
 * @param benchmarkCandles Candle[] (例如 S&P 500 或 0050)
 * @param riskFreeRate 年化無風險利率 (預設 2.0%)
 */
export function calculateRiskMetrics(
  holdingsWeights: Map<string, number>,
  candleMap: Map<string, Candle[]>,
  benchmarkCandles: Candle[] = [],
  riskFreeRate = 0.02,
): RiskMetrics {
  if (holdingsWeights.size === 0) {
    return getEmptyMetrics();
  }

  // 1. 各市場休市日不同：缺價的日子沿用前一個收盤價，報酬落在復市當天
  const series = new Map<string, Map<string, number>>();
  const dates = new Set<string>();
  for (const [symbol, candles] of candleMap.entries()) {
    if (!holdingsWeights.has(symbol)) continue;
    const prices = new Map<string, number>();
    for (const c of candles) {
      if (!c.close) continue;
      prices.set(c.time, c.close);
      dates.add(c.time);
    }
    if (prices.size > 0) series.set(symbol, prices);
  }
  const benchMap = new Map<string, number>();
  for (const b of benchmarkCandles) if (b.close) benchMap.set(b.time, b.close);

  const sortedDates = Array.from(dates).sort();
  if (sortedDates.length < 5) return getEmptyMetrics();

  // 2. 計算每日報酬率
  const portfolioReturns: { date: string; ret: number }[] = [];
  const benchmarkReturns: { date: string; ret: number }[] = [];
  const last = new Map<string, number>();
  // 基準可能比投組第一天更早有資料，先找出起始價
  let benchLast = lastValueBefore(benchMap, sortedDates[0]);

  for (const date of sortedDates) {
    let dailyPortReturn = 0;
    let totalActiveWeight = 0;
    for (const [sym, prices] of series) {
      const prev = last.get(sym);
      const price = prices.get(date) ?? prev;
      if (price == null) continue;
      if (prev != null) {
        const w = holdingsWeights.get(sym) ?? 0;
        dailyPortReturn += w * (price / prev - 1);
        totalActiveWeight += w;
      }
      last.set(sym, price);
    }

    const benchPrice = benchMap.get(date) ?? benchLast;
    const benchRet = benchLast != null && benchPrice != null ? benchPrice / benchLast - 1 : 0;
    benchLast = benchPrice;

    // 還沒上市或沒資料的標的不計，權重依當天有資料的標的重新分配
    if (totalActiveWeight > 0) {
      portfolioReturns.push({ date, ret: dailyPortReturn / totalActiveWeight });
      benchmarkReturns.push({ date, ret: benchRet });
    }
  }

  const n = portfolioReturns.length;
  if (n < 3) return getEmptyMetrics();

  // 3. 累積走勢與最大回撤 (MDD)
  let portVal = 1.0;
  let benchVal = 1.0;
  let peak = 1.0;
  let maxDD = 0;

  const timeSeries: ReturnPoint[] = [];

  for (let i = 0; i < n; i++) {
    const { date, ret } = portfolioReturns[i];
    const benchRet = benchmarkReturns[i]?.ret ?? 0;

    portVal *= 1 + ret;
    benchVal *= 1 + benchRet;

    if (portVal > peak) {
      peak = portVal;
    }

    const dd = peak > 0 ? (portVal - peak) / peak : 0;
    if (dd < maxDD) {
      maxDD = dd;
    }

    timeSeries.push({
      time: date,
      portfolio: round((portVal - 1) * 100),
      benchmark: round((benchVal - 1) * 100),
      drawdown: round(dd * 100),
    });
  }

  // 4. 統計年化數據 (以 252 交易日計)
  const cumulativeReturn = (portVal - 1) * 100;
  const years = n / 252;
  const annualizedReturn =
    years > 0 ? (Math.pow(portVal, 1 / years) - 1) * 100 : cumulativeReturn;

  const retValues = portfolioReturns.map((r) => r.ret);
  const meanRet = retValues.reduce((s, v) => s + v, 0) / n;

  // 年化標準差 (波動度)
  const variance =
    retValues.reduce((s, v) => s + Math.pow(v - meanRet, 2), 0) / (n - 1);
  const dailyVol = Math.sqrt(variance);
  const annualizedVolatility = dailyVol * Math.sqrt(252) * 100;

  // 下行標準差 (Downside deviation)
  const downsideSqSum = retValues.reduce(
    (s, v) => s + (v < 0 ? Math.pow(v, 2) : 0),
    0,
  );
  const downsideVol = Math.sqrt(downsideSqSum / n) * Math.sqrt(252) * 100;

  // 夏普值 (Sharpe Ratio)
  const annRetDecimal = annualizedReturn / 100;
  const annVolDecimal = annualizedVolatility / 100;
  const sharpeRatio =
    annVolDecimal > 0 ? (annRetDecimal - riskFreeRate) / annVolDecimal : 0;

  // 索提諾比率 (Sortino Ratio)
  const downsideDecimal = downsideVol / 100;
  const sortinoRatio =
    downsideDecimal > 0 ? (annRetDecimal - riskFreeRate) / downsideDecimal : 0;

  // 5. 貝他值 (Beta)
  let beta = 1.0;
  if (benchmarkReturns.length === n) {
    const bValues = benchmarkReturns.map((r) => r.ret);
    const bMean = bValues.reduce((s, v) => s + v, 0) / n;
    const bVar =
      bValues.reduce((s, v) => s + Math.pow(v - bMean, 2), 0) / (n - 1);

    if (bVar > 0) {
      let cov = 0;
      for (let i = 0; i < n; i++) {
        cov += (retValues[i] - meanRet) * (bValues[i] - bMean);
      }
      cov = cov / (n - 1);
      beta = cov / bVar;
    }
  }

  return {
    cumulativeReturn: round(cumulativeReturn),
    annualizedReturn: round(annualizedReturn),
    annualizedVolatility: round(annualizedVolatility),
    maxDrawdown: round(maxDD * 100),
    sharpeRatio: round(sharpeRatio, 2),
    sortinoRatio: round(sortinoRatio, 2),
    beta: round(beta, 2),
    dataPointsCount: n,
    timeSeries,
  };
}

function lastValueBefore(map: Map<string, number>, date: string): number | undefined {
  let found: string | undefined;
  for (const key of map.keys()) if (key <= date && (!found || key > found)) found = key;
  return found ? map.get(found) : undefined;
}

/**
 * 個股相對基準的 Beta。只用兩邊都有開盤的日子；樣本不足 60 天回傳 undefined，
 * 由呼叫端改用預設假設。
 */
export function calculateBeta(asset: Candle[], benchmark: Candle[]): number | undefined {
  const bench = new Map(benchmark.filter((c) => c.close > 0).map((c) => [c.time, c.close]));
  const common = asset.filter((c) => c.close > 0 && bench.has(c.time));
  if (common.length < 61) return undefined;
  const ra: number[] = [];
  const rb: number[] = [];
  for (let i = 1; i < common.length; i += 1) {
    ra.push(common[i].close / common[i - 1].close - 1);
    rb.push(bench.get(common[i].time)! / bench.get(common[i - 1].time)! - 1);
  }
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const ma = mean(ra);
  const mb = mean(rb);
  let cov = 0;
  let variance = 0;
  for (let i = 0; i < ra.length; i += 1) {
    cov += (ra[i] - ma) * (rb[i] - mb);
    variance += (rb[i] - mb) ** 2;
  }
  return variance > 0 ? round(cov / variance, 2) : undefined;
}

function getEmptyMetrics(): RiskMetrics {
  return {
    cumulativeReturn: 0,
    annualizedReturn: 0,
    annualizedVolatility: 0,
    maxDrawdown: 0,
    sharpeRatio: 0,
    sortinoRatio: 0,
    beta: 1,
    dataPointsCount: 0,
    timeSeries: [],
  };
}

function round(n: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}
