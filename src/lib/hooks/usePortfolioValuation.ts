import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { valuePortfolio } from '@/lib/portfolioValue';
import { portfolioQueryOptions } from '@/lib/queries/portfolio';
import { useStockStore } from '@/store/useStockStore';
import { useCurrency } from './useCurrency';

/**
 * 持股＋即時報價，並全部換算成目前顯示幣別。
 * 任何跨幣別的加總、權重都要用這裡的結果，不要自己把 marketValue 相加。
 */
export function usePortfolioValuation() {
  const holdings = useStockStore((s) => s.holdings);
  const { baseCurrency, fxRates } = useCurrency();
  const query = useQuery(portfolioQueryOptions(holdings));
  const data = query.data;

  const valuation = useMemo(
    () => valuePortfolio(data?.holdings ?? [], baseCurrency, fxRates),
    [data, baseCurrency, fxRates],
  );

  return {
    valuation,
    failedSymbols: data?.failed ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    hasHoldings: holdings.length > 0,
  };
}
