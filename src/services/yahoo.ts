import axios from 'axios';
import type {
  Candle,
  DividendEvent,
  Quote,
  Resolution,
  SearchResult,
  SplitEvent,
} from '@/types/stock';

const YAHOO_BASE_URL = import.meta.env.VITE_YAHOO_PROXY_URL ?? '/yahoo';
const yahoo = axios.create({ baseURL: YAHOO_BASE_URL, timeout: 12_000 });

interface YahooEvents {
  dividends?: Record<string, { amount: number; date: number }>;
  splits?: Record<
    string,
    { date: number; numerator: number; denominator: number; splitRatio?: string }
  >;
}

interface YahooChartResult {
  meta: {
    symbol: string;
    currency?: string;
    regularMarketPrice?: number;
    regularMarketOpen?: number;
    regularMarketPreviousClose?: number;
    chartPreviousClose?: number;
    previousClose?: number;
    regularMarketDayHigh?: number;
    regularMarketDayLow?: number;
    regularMarketVolume?: number;
    fiftyTwoWeekHigh?: number;
    fiftyTwoWeekLow?: number;
    longName?: string;
    shortName?: string;
    exchangeName?: string;
    fullExchangeName?: string;
    /** 交易所時區與 UTC 的差距（秒） */
    gmtoffset?: number;
    marketCap?: number;
  };
  timestamp?: number[];
  events?: YahooEvents;
  indicators: {
    quote: [
      {
        open: (number | null)[];
        high: (number | null)[];
        low: (number | null)[];
        close: (number | null)[];
        volume: (number | null)[];
      },
    ];
  };
}

interface YahooChartResponse {
  chart: {
    result?: YahooChartResult[];
    error: { code: string; description: string } | null;
  };
}

interface YahooSearchResponse {
  quotes?: Array<{
    symbol: string;
    shortname?: string;
    longname?: string;
    exchange?: string;
    exchDisp?: string;
    quoteType?: string;
  }>;
}

const INTERVAL_MAP: Record<Resolution, { interval: string; range: string }> = {
  '1D': { interval: '1d', range: '2y' },
  '1W': { interval: '1wk', range: '5y' },
  '1M': { interval: '1mo', range: 'max' },
};

export interface ChartBundle {
  candles: Candle[];
  quote: Quote;
  dividends: DividendEvent[];
  splits: SplitEvent[];
}

/**
 * 包一層 retry：429 / 5xx / 網路錯誤指數退避一次。
 * 不重試的情況：4xx（除 429）—— 那通常是代號錯，重打也沒用。
 */
async function withRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = (err as { response?: { status?: number } })?.response?.status;
      const retryable = status == null || status === 429 || status >= 500;
      if (!retryable || i === attempts - 1) throw err;
      const delay = 250 * Math.pow(3, i) + Math.random() * 100;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

async function fetchChartResult(
  symbol: string,
  params: Record<string, string | boolean>,
): Promise<YahooChartResult> {
  const { data } = await withRetry(() =>
    yahoo.get<YahooChartResponse>(
      `/v8/finance/chart/${encodeURIComponent(symbol)}`,
      { params: { includePrePost: false, ...params } },
    ),
  );
  if (data.chart.error) throw new Error(data.chart.error.description);
  const result = data.chart.result?.[0];
  if (!result) throw new Error(`Yahoo 無此代號的資料：${symbol}`);
  return result;
}

function parseCandlesFromResult(result: YahooChartResult): Candle[] {
  const { timestamp = [], indicators } = result;
  const offset = result.meta.gmtoffset ?? 0;
  const q = indicators.quote[0];
  const candles: Candle[] = [];
  for (let i = 0; i < timestamp.length; i += 1) {
    const o = q.open[i];
    const h = q.high[i];
    const l = q.low[i];
    const c = q.close[i];
    if (o == null || h == null || l == null || c == null) continue;
    candles.push({
      time: unixToISODate(timestamp[i], offset),
      open: rPrice(o),
      high: rPrice(h),
      low: rPrice(l),
      close: rPrice(c),
      volume: q.volume[i] ?? 0,
    });
  }
  return candles;
}

function parseEvents(
  events: YahooEvents | undefined,
  offset = 0,
): {
  dividends: DividendEvent[];
  splits: SplitEvent[];
} {
  const dividends: DividendEvent[] = events?.dividends
    ? Object.values(events.dividends).map((d) => ({
        date: unixToISODate(d.date, offset),
        amount: r4(d.amount),
      }))
    : [];

  const splits: SplitEvent[] = events?.splits
    ? Object.values(events.splits).map((s) => ({
        date: unixToISODate(s.date, offset),
        numerator: s.numerator,
        denominator: s.denominator,
        ratio: s.denominator > 0 ? s.numerator / s.denominator : 1,
      }))
    : [];

  return { dividends, splits };
}

/** 完整版：抓 K 線 + meta + events，給 StockDetail / Dashboard 主圖用 */
export async function yahooChart(
  symbol: string,
  resolution: Resolution,
): Promise<ChartBundle> {
  const { interval, range } = INTERVAL_MAP[resolution];
  const result = await fetchChartResult(symbol, {
    interval,
    range,
    events: 'div,split',
  });
  const candles = parseCandlesFromResult(result);
  const quote = buildQuoteFromMeta(result.meta, candles);
  const { dividends, splits } = parseEvents(result.events, result.meta.gmtoffset);
  return { candles, quote, dividends, splits };
}

/** 輕量報價：只抓 5 日 K 線，供即時價格輪詢 */
export async function yahooQuote(symbol: string): Promise<Quote> {
  const result = await fetchChartResult(symbol, {
    interval: '1d',
    range: '5d',
  });
  const candles = parseCandlesFromResult(result);
  return buildQuoteFromMeta(result.meta, candles);
}

/**
 * 精簡版：每支只抓 5 天 1d K 線，比完整版省 ~100x 資料量。
 * 分批送 + 每支自帶 retry，避免 watchlist 變大後一次打掛被 429。
 */
export interface QuotesResult {
  quotes: Quote[];
  failed: string[];
}

const QUOTES_CHUNK_SIZE = 5;

async function fetchOneQuoteLite(sym: string): Promise<Quote> {
  return yahooQuote(sym);
}

export async function yahooQuotesLite(
  symbols: string[],
): Promise<QuotesResult> {
  if (symbols.length === 0) return { quotes: [], failed: [] };

  const quotes: Quote[] = [];
  const failed: string[] = [];

  for (let i = 0; i < symbols.length; i += QUOTES_CHUNK_SIZE) {
    const chunk = symbols.slice(i, i + QUOTES_CHUNK_SIZE);
    const settled = await Promise.allSettled(chunk.map(fetchOneQuoteLite));
    settled.forEach((s, idx) => {
      if (s.status === 'fulfilled') quotes.push(s.value);
      else failed.push(chunk[idx]);
    });
  }

  return { quotes, failed };
}

/** 市場匯率：1 單位外幣 = 多少 TWD。抓不到的幣別不放進結果 */
export async function yahooFxRates(currencies: string[]): Promise<Record<string, number>> {
  const settled = await Promise.allSettled(
    currencies.map(async (c) => {
      const result = await fetchChartResult(`${c}TWD=X`, { interval: '1d', range: '5d' });
      const price = result.meta.regularMarketPrice;
      if (price == null || !(price > 0)) throw new Error(`沒有 ${c} 的匯率`);
      return [c, Math.round(price * 1e6) / 1e6] as const;
    }),
  );
  return Object.fromEntries(
    settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : [])),
  );
}

const fxHistoryCache = new Map<string, Promise<number | null>>();

/** 指定日期（遇假日取前一個交易日）的匯率：1 單位外幣 = 多少 TWD */
export function yahooFxRateOn(currency: string, date: string): Promise<number | null> {
  const key = `${currency}|${date}`;
  const cached = fxHistoryCache.get(key);
  if (cached) return cached;
  const request = (async () => {
    const end = isoToUnix(date) + 2 * 86_400;
    const result = await fetchChartResult(`${currency}TWD=X`, {
      interval: '1d',
      period1: String(end - 12 * 86_400),
      period2: String(end),
    });
    const offset = result.meta.gmtoffset ?? 0;
    const closes = result.indicators.quote[0].close ?? [];
    let rate: number | null = null;
    (result.timestamp ?? []).forEach((t, i) => {
      if (unixToISODate(t, offset) <= date && closes[i] != null) rate = closes[i];
    });
    return rate == null ? null : Math.round(rate * 1e4) / 1e4;
  })();
  request.catch(() => fxHistoryCache.delete(key));
  fxHistoryCache.set(key, request);
  return request;
}

export interface PriceHistory {
  symbol: string;
  currency: string;
  /** 已還原分割的收盤價，由舊到新 */
  closes: Array<{ time: string; close: number }>;
  dividends: DividendEvent[];
  splits: SplitEvent[];
}

/** 從指定日期到今天的每日收盤價與除權息事件，計算長期報酬用 */
export async function yahooHistory(symbol: string, from: string): Promise<PriceHistory> {
  const result = await fetchChartResult(symbol, {
    interval: '1d',
    period1: String(isoToUnix(from) - 7 * 86_400),
    period2: String(Math.floor(Date.now() / 1000)),
    events: 'div,split',
  });
  const offset = result.meta.gmtoffset ?? 0;
  const closes = result.indicators.quote[0].close ?? [];
  return {
    symbol,
    currency: result.meta.currency ?? 'USD',
    closes: (result.timestamp ?? []).flatMap((t, i) => {
      const close = closes[i];
      return close == null ? [] : [{ time: unixToISODate(t, offset), close }];
    }),
    ...parseEvents(result.events, offset),
  };
}

/** 只要除權息與分割事件時用季線，資料量約為日線的 3% */
export async function yahooEvents(
  symbol: string,
  from: string,
): Promise<{ dividends: DividendEvent[]; splits: SplitEvent[] }> {
  const result = await fetchChartResult(symbol, {
    interval: '3mo',
    period1: String(isoToUnix(from)),
    period2: String(Math.floor(Date.now() / 1000)),
    events: 'div,split',
  });
  const { dividends, splits } = parseEvents(result.events, result.meta.gmtoffset);
  return {
    dividends: dividends.filter((d) => d.date >= from),
    splits: splits.filter((s) => s.date >= from),
  };
}

export async function yahooSearch(query: string): Promise<SearchResult[]> {
  if (!query.trim()) return [];
  const { data } = await withRetry(() =>
    yahoo.get<YahooSearchResponse>('/v1/finance/search', {
      params: { q: query, quotesCount: 8, newsCount: 0 },
    }),
  );
  return (data.quotes ?? [])
    .filter(
      (q) =>
        q.quoteType === 'EQUITY' ||
        q.quoteType === 'ETF' ||
        q.quoteType === 'INDEX',
    )
    .map((q) => ({
      symbol: q.symbol,
      name: q.longname ?? q.shortname ?? q.symbol,
      exchange: q.exchDisp ?? q.exchange ?? 'N/A',
    }));
}

function buildQuoteFromMeta(
  meta: YahooChartResult['meta'],
  candles: Candle[],
): Quote {
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const price = meta.regularMarketPrice ?? last?.close ?? 0;
  const prevClose =
    meta.regularMarketPreviousClose ??
    meta.previousClose ??
    prev?.close ??
    meta.chartPreviousClose ??
    last?.close ??
    0;
  const change = r2(price - prevClose);
  const changePercent = prevClose ? r2((change / prevClose) * 100) : 0;
  const avgVolume = estimateAvgVolume(candles, 20);
  const fiftyTwoWeekHigh =
    meta.fiftyTwoWeekHigh ?? estimateRecent(candles, 'high', 252);
  const fiftyTwoWeekLow =
    meta.fiftyTwoWeekLow ?? estimateRecent(candles, 'low', 252);

  return {
    symbol: meta.symbol,
    name: meta.longName ?? meta.shortName ?? meta.symbol,
    price: r2(price),
    change,
    changePercent,
    previousClose: r2(prevClose),
    open: meta.regularMarketOpen != null ? r2(meta.regularMarketOpen) : last?.open,
    dayHigh: meta.regularMarketDayHigh ?? last?.high,
    dayLow: meta.regularMarketDayLow ?? last?.low,
    fiftyTwoWeekHigh: fiftyTwoWeekHigh != null ? r2(fiftyTwoWeekHigh) : undefined,
    fiftyTwoWeekLow: fiftyTwoWeekLow != null ? r2(fiftyTwoWeekLow) : undefined,
    volume: meta.regularMarketVolume ?? last?.volume,
    avgVolume,
    currency: meta.currency ?? 'USD',
    exchangeName: meta.fullExchangeName ?? meta.exchangeName,
    marketCap: meta.marketCap,
  };
}

/** 以交易所當地日期為準：倫敦夏令時間的日線時間戳是前一天 23:00 UTC */
function unixToISODate(unix: number, offsetSeconds = 0): string {
  const day = Math.floor((unix + offsetSeconds) / 86_400);
  let iso = isoDays.get(day);
  if (!iso) {
    iso = new Date(day * 86_400_000).toISOString().slice(0, 10);
    isoDays.set(day, iso);
  }
  return iso;
}

/** 每檔股票的交易日幾乎相同，算過的日期留著重複使用 */
const isoDays = new Map<number, string>();

function isoToUnix(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000);
}

/** 低價股與匯率保留 4 位，其餘 2 位 */
function rPrice(n: number): number {
  return Math.abs(n) < 10 ? r4(n) : r2(n);
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function r4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function estimateAvgVolume(candles: Candle[], window: number): number | undefined {
  if (candles.length === 0) return undefined;
  const slice = candles.slice(-window);
  const sum = slice.reduce((s, c) => s + (c.volume || 0), 0);
  return slice.length ? Math.round(sum / slice.length) : undefined;
}

function estimateRecent(
  candles: Candle[],
  key: 'high' | 'low',
  window: number,
): number | undefined {
  if (candles.length === 0) return undefined;
  const slice = candles.slice(-window);
  if (key === 'high') return Math.max(...slice.map((c) => c.high));
  return Math.min(...slice.map((c) => c.low));
}
