import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  findMissingDividends,
  findMissingSplits,
  type MissingDividend,
  type MissingSplit,
} from '@/lib/corporateActions';
import { guessCurrency } from '@/lib/fx';
import { rateOnOrBefore } from '@/lib/performance';
import { withheldDividendTax } from '@/lib/taxAnalytics';
import { fetchEvents, fetchHistory } from '@/services/stocks';
import { useStockStore } from '@/store/useStockStore';
import type { Transaction } from '@/types/stock';

interface SymbolEvents {
  symbol: string;
  from: string;
  events: Awaited<ReturnType<typeof fetchEvents>>;
}

/** 比對公開的除權息、分割資料，找出帳本還沒記的事件 */
export function useLedgerHints() {
  const transactions = useStockStore((s) => s.transactions);

  // 每檔從第一筆交易日開始查，已全數賣出的也要查（持有期間可能領過股利）
  const starts = useMemo(() => {
    const first = new Map<string, string>();
    for (const t of transactions) {
      const cur = first.get(t.symbol);
      if (!cur || t.tradedAt < cur) first.set(t.symbol, t.tradedAt);
    }
    return [...first].map(([symbol, from]) => ({ symbol, from })).sort((a, b) =>
      a.symbol.localeCompare(b.symbol),
    );
  }, [transactions]);

  const { data: events } = useQuery({
    queryKey: ['ledger-events', starts.map((s) => `${s.symbol}@${s.from}`).join(',')],
    queryFn: async (): Promise<SymbolEvents[]> => {
      const results = await Promise.allSettled(
        starts.map(async (s) => ({ ...s, events: await fetchEvents(s.symbol, s.from) })),
      );
      return results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    },
    enabled: starts.length > 0,
    staleTime: 6 * 60 * 60_000,
  });

  // 只有帳本缺分割紀錄的標的才需要抓歷史價來判斷
  const unsplit = useMemo(
    () =>
      (events ?? []).filter(
        (e) => findMissingSplits(transactions, e.symbol, e.events.splits).length > 0,
      ),
    [events, transactions],
  );
  const { data: closes, isPending: closesPending } = useQuery({
    queryKey: ['ledger-closes', unsplit.map((e) => `${e.symbol}@${e.from}`).join(',')],
    queryFn: async () => {
      const results = await Promise.allSettled(unsplit.map((e) => fetchHistory(e.symbol, e.from)));
      return new Map(
        results.flatMap((r) =>
          r.status === 'fulfilled' ? [[r.value.symbol, r.value.closes] as const] : [],
        ),
      );
    },
    enabled: unsplit.length > 0,
    staleTime: 6 * 60 * 60_000,
  });

  const splits: MissingSplit[] = useMemo(() => {
    if (unsplit.length > 0 && closesPending) return [];
    return unsplit
      .flatMap((e) => {
        const list = closes?.get(e.symbol) ?? [];
        return findMissingSplits(transactions, e.symbol, e.events.splits, (date) =>
          rateOnOrBefore(list, date),
        );
      })
      .filter((s) => s.likelyUnadjusted)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [unsplit, closes, closesPending, transactions]);

  const dividends: MissingDividend[] = useMemo(
    () =>
      (events ?? [])
        .flatMap((e) =>
          findMissingDividends(transactions, e.symbol, e.events.dividends, e.events.splits),
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [events, transactions],
  );

  return { splits, dividends };
}

export function splitToTransaction(s: MissingSplit): Omit<Transaction, 'id' | 'realizedGainLoss'> {
  return {
    symbol: s.symbol,
    type: 'SPLIT',
    shares: s.ratio,
    price: 0,
    fee: 0,
    tradedAt: s.date,
    note: '依公開資料補登',
  };
}

/** 補登的股利附上常見的預扣稅，匯入後仍可逐筆修改 */
export async function dividendsToTransactions(
  items: MissingDividend[],
): Promise<Omit<Transaction, 'id' | 'realizedGainLoss'>[]> {
  const from = items.reduce((min, d) => (d.date < min ? d.date : min), items[0]?.date ?? '');
  const currencies = [...new Set(items.map((d) => guessCurrency(d.symbol)))].filter(
    (c) => c !== 'TWD',
  );
  const rates = new Map(
    await Promise.all(
      currencies.map(async (c) => {
        const history = await fetchHistory(`${c}TWD=X`, from).catch(() => null);
        return [c, history?.closes ?? []] as const;
      }),
    ),
  );
  return items.map((d) => {
    const currency = guessCurrency(d.symbol);
    const gross = d.amount * d.shares;
    return {
      symbol: d.symbol,
      type: 'DIVIDEND' as const,
      shares: d.shares,
      price: d.amount,
      fee: 0,
      tax: withheldDividendTax(d.symbol, currency, gross),
      fxRate: currency === 'TWD' ? undefined : rateOnOrBefore(rates.get(currency) ?? [], d.date),
      tradedAt: d.date,
      note: '依公開資料補登，日期為除息日',
    };
  });
}
