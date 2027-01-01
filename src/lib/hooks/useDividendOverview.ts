import { useMemo } from 'react';
import { calculatePortfolioDividends } from '@/lib/dividendForecast';
import { useStockStore } from '@/store/useStockStore';
import type { DividendEvent, Quote, SplitEvent } from '@/types/stock';
import { usePortfolioBundles } from './usePortfolioBundles';

/** 整體股利概況。base 是合計要用的幣別，稅務計算固定用 TWD */
export function useDividendOverview(base: string) {
  const holdings = useStockStore((s) => s.holdings);
  const transactions = useStockStore((s) => s.transactions);
  const fxRates = useStockStore((s) => s.fxRates);
  const symbols = useMemo(() => holdings.map((h) => h.symbol), [holdings]);
  const query = usePortfolioBundles(symbols);
  const { data } = query;

  const overview = useMemo(() => {
    if (!data || holdings.length === 0) return null;
    const quotes = new Map<string, Quote>();
    const dividends = new Map<string, DividendEvent[]>();
    const splits = new Map<string, SplitEvent[]>();
    for (const [symbol, bundle] of Object.entries(data)) {
      quotes.set(symbol, bundle.quote);
      dividends.set(symbol, bundle.dividends);
      splits.set(symbol, bundle.splits);
    }
    return calculatePortfolioDividends(
      holdings,
      transactions,
      quotes,
      dividends,
      base,
      fxRates,
      splits,
    );
  }, [data, holdings, transactions, base, fxRates]);

  return { overview, query };
}
