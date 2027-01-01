import {
  buildMockCandles,
  buildMockQuote,
  searchSymbols,
} from './mockData';
import {
  yahooChart,
  yahooEvents,
  yahooFxRateOn,
  yahooFxRates,
  yahooHistory,
  yahooQuote,
  yahooQuotesLite,
  yahooSearch,
  type ChartBundle,
  type PriceHistory,
} from './yahoo';
import { DEFAULT_FX_RATES, guessCurrency, type FxRates } from '@/lib/fx';
import { loadTwMarket } from '@/lib/twMarket';
import type {
  Candle,
  DividendEvent,
  Holding,
  PortfolioHolding,
  Quote,
  Resolution,
  SearchResult,
  SplitEvent,
} from '@/types/stock';

const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';

async function fake<T>(value: T, delay = 120): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), delay));
}

/** 台股改用官方中文簡稱；清單載不到就保留原名 */
async function withTwNames<T extends { symbol: string; name: string }>(items: T[]): Promise<T[]> {
  if (!items.some((q) => /\.TWO?$/.test(q.symbol))) return items;
  const market = await loadTwMarket();
  return items.map((q) => ({ ...q, name: market?.nameOf(q.symbol) ?? q.name }));
}

export async function fetchCandles(
  symbol: string,
  resolution: Resolution = '1D',
): Promise<Candle[]> {
  if (USE_MOCK) return fake(buildMockCandles(symbol));
  const { candles } = await yahooChart(symbol, resolution);
  return candles;
}

export async function fetchChartBundle(
  symbol: string,
  resolution: Resolution = '1D',
): Promise<ChartBundle> {
  if (USE_MOCK) {
    const candles = await fake(buildMockCandles(symbol));
    return {
      candles,
      quote: buildMockQuote(symbol),
      dividends: [] as DividendEvent[],
      splits: [] as SplitEvent[],
    };
  }
  const bundle = await yahooChart(symbol, resolution);
  return { ...bundle, quote: (await withTwNames([bundle.quote]))[0] };
}

export async function fetchQuote(symbol: string): Promise<Quote> {
  if (USE_MOCK) return fake(buildMockQuote(symbol));
  return (await withTwNames([await yahooQuote(symbol)]))[0];
}

export interface FetchQuotesResult {
  quotes: Quote[];
  failed: string[];
}

export async function fetchQuotes(
  symbols: string[],
): Promise<FetchQuotesResult> {
  if (symbols.length === 0) return { quotes: [], failed: [] };
  if (USE_MOCK) {
    const quotes = await fake(symbols.map(buildMockQuote));
    return { quotes, failed: [] };
  }
  const { quotes, failed } = await yahooQuotesLite(symbols);
  return { quotes: await withTwNames(quotes), failed };
}

export interface FetchPortfolioResult {
  holdings: PortfolioHolding[];
  failed: string[];
  stale: boolean;
}

export async function fetchPortfolio(
  holdings: Holding[],
): Promise<FetchPortfolioResult> {
  if (holdings.length === 0) return { holdings: [], failed: [], stale: false };
  const { quotes, failed } = await fetchQuotes(holdings.map((h) => h.symbol));
  const quoteMap = new Map(quotes.map((q) => [q.symbol, q]));
  const enriched: PortfolioHolding[] = holdings.map((h) => {
    const q = quoteMap.get(h.symbol);
    const price = q?.price ?? h.avgCost;
    const change = q?.change ?? 0;
    const changePercent = q?.changePercent ?? 0;
    const marketValue = round(h.shares * price);
    const cost = h.shares * h.avgCost;
    const gainLoss = round(marketValue - cost);
    return {
      symbol: h.symbol,
      name: q?.name ?? h.symbol,
      shares: h.shares,
      avgCost: h.avgCost,
      price: round(price),
      change,
      changePercent,
      marketValue,
      gainLoss,
      gainLossPercent: cost ? round((gainLoss / cost) * 100) : 0,
      currency: q?.currency ?? guessCurrency(h.symbol),
      avgFxRate: h.avgFxRate,
    };
  });
  return { holdings: enriched, failed, stale: failed.length > 0 };
}

export async function fetchFxRates(currencies: string[]): Promise<FxRates> {
  if (USE_MOCK) return fake(DEFAULT_FX_RATES);
  return yahooFxRates(currencies);
}

export async function fetchFxRateOn(currency: string, date: string): Promise<number | null> {
  if (currency === 'TWD') return 1;
  if (USE_MOCK) return fake(DEFAULT_FX_RATES[currency] ?? null);
  return yahooFxRateOn(currency, date);
}

export async function fetchHistory(symbol: string, from: string): Promise<PriceHistory> {
  if (USE_MOCK) {
    const candles = await fake(buildMockCandles(symbol));
    return {
      symbol,
      currency: guessCurrency(symbol),
      closes: candles.map((c) => ({ time: c.time, close: c.close })),
      dividends: [],
      splits: [],
    };
  }
  return yahooHistory(symbol, from);
}

export async function fetchEvents(
  symbol: string,
  from: string,
): Promise<{ dividends: DividendEvent[]; splits: SplitEvent[] }> {
  if (USE_MOCK) return fake({ dividends: [], splits: [] });
  return yahooEvents(symbol, from);
}

export async function searchTickers(query: string): Promise<SearchResult[]> {
  if (USE_MOCK) return fake(searchSymbols(query), 80);
  const market = await loadTwMarket();
  const local: SearchResult[] = market?.search(query) ?? [];
  // 中文與數字代號以官方清單為主；英文可能是美股，讓 Yahoo 的結果排前面
  const localFirst = /^\d|[^\x00-\x7F]/.test(query.trim());
  const remote = await yahooSearch(query).catch((err) => {
    if (local.length > 0) return [];
    throw err;
  });
  const merged = localFirst ? [...local, ...remote] : [...remote, ...local];
  const seen = new Set<string>();
  const unique = merged.filter((r) => !seen.has(r.symbol) && seen.add(r.symbol)).slice(0, 10);
  return withTwNames(unique);
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
