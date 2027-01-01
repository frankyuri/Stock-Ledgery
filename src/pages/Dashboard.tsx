import { Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus, RefreshCw } from 'lucide-react';
import { WatchlistTable } from '@/components/tables/WatchlistTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { QuoteLine } from '@/components/ui/QuoteLine';
import { ResolutionSegment } from '@/components/ui/ResolutionSegment';
import { Skeleton } from '@/components/ui/Skeleton';
import { SymbolSearchInput } from '@/components/ui/SymbolSearchInput';
import { cn } from '@/lib/cn';
import { lazyRetry } from '@/lib/lazyPage';
import { changeColor, formatNumber, formatPercent } from '@/lib/format';
import { symbolsKey } from '@/lib/queryKeys';
import { useToast } from '@/lib/toast';
import { fetchChartBundle, fetchQuote, fetchQuotes } from '@/services/stocks';
import { useStockStore } from '@/store/useStockStore';
import type { Quote, Resolution, SearchResult } from '@/types/stock';

const StockChart = lazyRetry(
  () => import('@/components/charts/StockChart').then((m) => ({ default: m.StockChart })),
  'StockChart',
);

const INDICES = [
  { symbol: '^TWII', label: '台股加權' },
  { symbol: '^GSPC', label: 'S&P 500' },
  { symbol: '^IXIC', label: 'Nasdaq' },
  { symbol: '^DJI', label: '道瓊工業' },
  { symbol: '^SOX', label: '費城半導體' },
  { symbol: 'TSM', label: '台積電 ADR' },
  { symbol: 'BTC-USD', label: '比特幣' },
];
const INDEX_SYMBOLS = INDICES.map((x) => x.symbol);
const CHART_REFETCH_MS = 5 * 60_000;
const QUOTE_REFETCH_MS = 60_000;

export function Dashboard() {
  const selected = useStockStore((s) => s.selectedSymbol);
  const setSelected = useStockStore((s) => s.setSelectedSymbol);
  const watchlist = useStockStore((s) => s.watchlist);
  const addToWatchlist = useStockStore((s) => s.addToWatchlist);
  const removeFromWatchlist = useStockStore((s) => s.removeFromWatchlist);
  const qc = useQueryClient();
  const toast = useToast();

  const [resolution, setResolution] = useState<Resolution>('1D');
  const [adding, setAdding] = useState(false);
  const [addQuery, setAddQuery] = useState('');

  const indices = useQuery({
    queryKey: ['quotes-lite', symbolsKey(INDEX_SYMBOLS)],
    queryFn: () => fetchQuotes(INDEX_SYMBOLS),
    refetchInterval: QUOTE_REFETCH_MS,
  });
  const bundle = useQuery({
    queryKey: ['chart-bundle', selected, resolution],
    queryFn: () => fetchChartBundle(selected, resolution),
    refetchInterval: CHART_REFETCH_MS,
  });
  const quoteQuery = useQuery({
    queryKey: ['quote', selected],
    queryFn: () => fetchQuote(selected),
    refetchInterval: QUOTE_REFETCH_MS,
  });
  const watch = useQuery({
    queryKey: ['quotes-lite', symbolsKey(watchlist)],
    queryFn: () => fetchQuotes(watchlist),
    enabled: watchlist.length > 0,
    refetchInterval: QUOTE_REFETCH_MS,
  });

  const indexQuotes = new Map((indices.data?.quotes ?? []).map((q) => [q.symbol, q]));
  const quote = quoteQuery.data ?? bundle.data?.quote;
  const title = INDICES.find((x) => x.symbol === selected)?.label ?? quote?.name ?? selected;
  const failed = watch.data?.failed.filter((s) => watchlist.includes(s)) ?? [];
  const refreshing = indices.isRefetching || bundle.isRefetching || watch.isRefetching;

  function add(result: SearchResult) {
    if (watchlist.includes(result.symbol)) toast.info(`${result.symbol} 已在自選股裡`);
    else {
      addToWatchlist(result.symbol);
      toast.success(`已加入自選股：${result.symbol}`);
    }
    setAddQuery('');
    setAdding(false);
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader title="大盤" hint="主要指數與自選股，開著頁面時每分鐘更新。">
        <button
          type="button"
          onClick={() => {
            for (const key of ['quotes-lite', 'quote', 'chart-bundle']) {
              void qc.invalidateQueries({ queryKey: [key] });
            }
          }}
          disabled={refreshing}
          className="btn-icon"
          aria-label="重新整理行情"
        >
          <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
        </button>
      </PageHeader>

      <div className="no-scrollbar card -mx-3.5 flex overflow-x-auto rounded-none border-x-0 sm:mx-0 sm:grid sm:grid-cols-4 sm:rounded-2xl sm:border-x xl:grid-cols-7">
        {INDICES.map((ix) => (
          <IndexButton
            key={ix.symbol}
            label={ix.label}
            quote={indexQuotes.get(ix.symbol)}
            loading={indices.isLoading}
            selected={selected === ix.symbol}
            onClick={() => setSelected(ix.symbol)}
          />
        ))}
      </div>

      <section className="card">
        <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-4 sm:px-6 sm:pt-5">
          <div className="min-w-0">
            <h2 className="flex items-baseline gap-2">
              <span className="section-title truncate">{title}</span>
              {title !== selected && (
                <span className="text-xs text-slate-500 dark:text-zinc-400">{selected}</span>
              )}
            </h2>
            <div className="mt-1">
              <QuoteLine quote={quote} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ResolutionSegment value={resolution} onChange={setResolution} />
            <Link to={`/stock/${encodeURIComponent(selected)}`} className="btn">
              個股頁
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
        <div className="card-body pt-4 sm:pt-4">
          {bundle.isLoading ? (
            <Skeleton className="h-[480px] w-full" />
          ) : bundle.data && bundle.data.candles.length > 0 ? (
            <Suspense fallback={<Skeleton className="h-[480px] w-full" />}>
              <StockChart
                symbol={selected}
                name={title}
                quote={quote}
                data={bundle.data.candles}
                resolution={resolution}
                onResolutionChange={setResolution}
                watchlist={watchlist}
                onSelectSymbol={setSelected}
              />
            </Suspense>
          ) : (
            <p className="py-16 text-center text-sm text-slate-500 dark:text-zinc-400">
              目前抓不到 {selected} 的走勢，請稍後按右上角重新整理。
            </p>
          )}
        </div>
      </section>

      {/* 搜尋建議要能蓋出卡片，所以這張卡不裁切 */}
      <section className="card">
        <div className="card-header flex-wrap pb-3">
          <div>
            <h2 className="section-title">自選股</h2>
            <p className="section-hint">點一列就在上方看走勢</p>
          </div>
          {adding ? (
            <div className="flex w-full items-center gap-2 sm:w-96">
              <SymbolSearchInput
                value={addQuery}
                onChange={setAddQuery}
                onSelect={add}
                placeholder="代號或名稱"
                autoFocus
                className="min-w-0 flex-1"
              />
              <button type="button" onClick={() => setAdding(false)} className="btn">
                取消
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setAdding(true)} className="btn">
              <Plus className="h-4 w-4" aria-hidden />
              加入
            </button>
          )}
        </div>

        {watchlist.length === 0 ? (
          <p className="px-6 pb-10 pt-4 text-center text-sm text-slate-500 dark:text-zinc-400">
            還沒有自選股，按右上角「加入」搜尋代號或名稱。
          </p>
        ) : watch.isLoading ? (
          <div className="p-4 sm:p-6">
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <>
            <WatchlistTable
              data={watch.data?.quotes ?? []}
              onRemove={removeFromWatchlist}
              onSelectSymbol={setSelected}
              selectedSymbol={selected}
            />
            {failed.length > 0 && (
              <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500 dark:border-zinc-800 dark:text-zinc-400 sm:px-6">
                暫時抓不到報價：{failed.join('、')}，會自動重試。
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function IndexButton({
  label,
  quote,
  loading,
  selected,
  onClick,
}: {
  label: string;
  quote?: Quote;
  loading: boolean;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className="relative w-36 shrink-0 px-4 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.03] sm:w-auto sm:py-4"
    >
      {selected && (
        <span aria-hidden className="absolute inset-x-4 top-0 h-[3px] rounded-full bg-accent" />
      )}
      <span
        className={cn(
          'block truncate text-xs font-medium',
          selected ? 'text-slate-900 dark:text-zinc-50' : 'text-slate-500 dark:text-zinc-400',
        )}
      >
        {label}
      </span>
      <span className="num mt-1 block font-num text-base font-bold text-slate-900 dark:text-zinc-100">
        {quote ? formatNumber(quote.price, quote.price >= 10_000 ? 0 : 2) : loading ? '…' : '—'}
      </span>
      <span
        className={cn('num block font-num text-xs font-semibold', quote && changeColor(quote.change))}
      >
        {quote ? formatPercent(quote.changePercent) : ' '}
      </span>
    </button>
  );
}
