import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { guessCurrency } from '@/lib/fx';
import { buildPerformance, type DatedClose, type SymbolHistory } from '@/lib/performance';
import { fetchHistory } from '@/services/stocks';
import { useStockStore } from '@/store/useStockStore';

/** 用整本帳本重建每日市值，算出實際報酬率；benchmark 為同期間的大盤走勢 */
export function usePerformance(base: string, benchmark: string) {
  const transactions = useStockStore((s) => s.transactions);
  const fxRates = useStockStore((s) => s.fxRates);

  const { starts, currencies, from } = useMemo(() => {
    const first = new Map<string, string>();
    for (const t of transactions) {
      const cur = first.get(t.symbol);
      if (!cur || t.tradedAt < cur) first.set(t.symbol, t.tradedAt);
    }
    const starts = [...first].sort(([a], [b]) => a.localeCompare(b));
    const needed = new Set([base, ...starts.map(([s]) => guessCurrency(s))]);
    needed.delete('TWD');
    return {
      starts,
      currencies: [...needed].sort(),
      from: starts.reduce((min, [, d]) => (d < min ? d : min), starts[0]?.[1] ?? ''),
    };
  }, [transactions, base]);

  const historyQuery = useQuery({
    queryKey: ['performance-history', starts.map((s) => s.join('@')).join(','), currencies.join()],
    queryFn: async () => {
      const [prices, fx] = await Promise.all([
        Promise.allSettled(starts.map(([symbol, date]) => fetchHistory(symbol, date))),
        Promise.allSettled(
          currencies.map(async (c) => {
            // 倫敦以便士報價，匯率用英鎊換算
            const pence = c === 'GBp';
            const h = await fetchHistory(`${pence ? 'GBP' : c}TWD=X`, from);
            const closes = pence
              ? h.closes.map((p) => ({ ...p, close: p.close / 100 }))
              : h.closes;
            return [c, closes] as const;
          }),
        ),
      ]);
      const histories: SymbolHistory[] = prices.flatMap((r) =>
        r.status === 'fulfilled' ? [r.value] : [],
      );
      const fxHistory = new Map<string, DatedClose[]>(
        fx.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])),
      );
      return { histories, fxHistory };
    },
    enabled: starts.length > 0,
    staleTime: 60 * 60_000,
  });

  const benchmarkQuery = useQuery({
    queryKey: ['benchmark-history', benchmark, from],
    queryFn: () => fetchHistory(benchmark, from),
    enabled: starts.length > 0,
    staleTime: 60 * 60_000,
  });

  const performance = useMemo(
    () =>
      historyQuery.data
        ? buildPerformance(
            transactions,
            historyQuery.data.histories,
            base,
            fxRates,
            historyQuery.data.fxHistory,
          )
        : null,
    [historyQuery.data, transactions, base, fxRates],
  );

  return {
    performance,
    benchmark: benchmarkQuery.data?.closes ?? null,
    isLoading: historyQuery.isLoading,
    isError: historyQuery.isError,
  };
}
