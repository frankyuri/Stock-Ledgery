import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, Bookmark, BookmarkCheck, Pencil, Plus } from 'lucide-react';
import type { ChartMarker } from '@/components/charts/StockChart';
import { QuickTradeModal } from '@/components/modals/QuickTradeModal';
import { RangeBar } from '@/components/tables/WatchlistTable';
import { QuoteLine } from '@/components/ui/QuoteLine';
import { ResolutionSegment } from '@/components/ui/ResolutionSegment';
import { Skeleton } from '@/components/ui/Skeleton';
import { chartPalette } from '@/lib/chartTheme';
import { CLOUD_ENABLED } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { lazyRetry } from '@/lib/lazyPage';
import { computeDividendStats, estimateAnnualIncome, type DividendStats } from '@/lib/dividends';
import {
  changeColor,
  formatCurrency,
  formatLarge,
  formatNumber,
  formatPercent,
  formatShares,
} from '@/lib/format';
import { TRANSACTION_TYPE_LABEL } from '@/lib/ledger';
import { priceReturns } from '@/lib/priceReturns';
import { useTheme } from '@/lib/theme';
import { useToast } from '@/lib/toast';
import { cashFlow, quantityText } from '@/lib/transactionView';
import { fetchChartBundle, fetchQuote } from '@/services/stocks';
import { useStockStore } from '@/store/useStockStore';
import type {
  Candle,
  DividendEvent,
  Holding,
  Quote,
  SplitEvent,
  Transaction,
  TransactionType,
} from '@/types/stock';

const StockChart = lazyRetry(
  () => import('@/components/charts/StockChart').then((m) => ({ default: m.StockChart })),
  'StockChart',
);

const CHART_REFETCH_MS = 5 * 60_000;
const QUOTE_REFETCH_MS = 60_000;
const TRADES_SHOWN = 10;

export function StockDetail() {
  const { symbol = 'AAPL' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { theme } = useTheme();
  const resolution = useStockStore((s) => s.resolution);
  const setResolution = useStockStore((s) => s.setResolution);
  const addToWatchlist = useStockStore((s) => s.addToWatchlist);
  const removeFromWatchlist = useStockStore((s) => s.removeFromWatchlist);
  const watchlist = useStockStore((s) => s.watchlist);
  const holding = useStockStore((s) => s.holdings.find((h) => h.symbol === symbol));
  const transactions = useStockStore((s) => s.transactions);
  const setSelected = useStockStore((s) => s.setSelectedSymbol);
  const [dialog, setDialog] = useState<{ type: TransactionType; edit: Transaction | null } | null>(
    null,
  );

  useEffect(() => {
    setSelected(symbol);
  }, [symbol, setSelected]);

  const bundle = useQuery({
    queryKey: ['chart-bundle', symbol, resolution],
    queryFn: () => fetchChartBundle(symbol, resolution),
    refetchInterval: CHART_REFETCH_MS,
  });
  // 漲跌幅與配息固定用日線算，切換週K、月K 時不會跟著變
  const daily = useQuery({
    queryKey: ['chart-bundle', symbol, '1D'],
    queryFn: () => fetchChartBundle(symbol, '1D'),
    refetchInterval: CHART_REFETCH_MS,
  });
  const quoteQuery = useQuery({
    queryKey: ['quote', symbol],
    queryFn: () => fetchQuote(symbol),
    refetchInterval: QUOTE_REFETCH_MS,
  });
  const quote = quoteQuery.data ?? bundle.data?.quote;
  const inWatchlist = watchlist.includes(symbol);

  const mine = useMemo(
    () => transactions.filter((t) => t.symbol === symbol),
    [transactions, symbol],
  );
  const events = bundle.data ?? daily.data;
  const dividends = useMemo(() => events?.dividends ?? [], [events]);
  const splits = useMemo(() => events?.splits ?? [], [events]);
  const stats = useMemo(
    () => computeDividendStats(symbol, transactions, dividends),
    [symbol, transactions, dividends],
  );

  const firstBar = bundle.data?.candles[0]?.time;
  const markers = useMemo<ChartMarker[]>(() => {
    if (!firstBar) return [];
    const c = chartPalette(theme === 'dark');
    const out: ChartMarker[] = [];
    for (const t of mine) {
      if (t.type !== 'BUY' && t.type !== 'SELL') continue;
      const buy = t.type === 'BUY';
      out.push({
        time: t.tradedAt,
        position: buy ? 'belowBar' : 'aboveBar',
        color: buy ? c.up : c.down,
        shape: buy ? 'arrowUp' : 'arrowDown',
        text: `${buy ? '買' : '賣'} ${formatShares(t.shares)}`,
      });
    }
    for (const d of dividends) {
      out.push({
        time: d.date,
        position: 'belowBar',
        color: c.primary,
        shape: 'circle',
      });
    }
    for (const s of splits) {
      out.push({
        time: s.date,
        position: 'aboveBar',
        color: c.reference,
        shape: 'square',
        text: `分割 ${s.numerator}:${s.denominator}`,
      });
    }
    // 早於圖表範圍的事件會全部擠在第一根，不畫
    return out.filter((m) => m.time >= firstBar);
  }, [mine, dividends, splits, firstBar, theme]);

  const trade = (type: TransactionType = 'BUY', edit: Transaction | null = null) =>
    setDialog({ type, edit });

  const name = quote && quote.name !== symbol ? quote.name : undefined;

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-baseline gap-x-3">
            <span className="page-title">{name ?? symbol}</span>
            {name && <span className="text-sm text-slate-500 dark:text-zinc-400">{symbol}</span>}
          </h1>
          <div className="mt-2">
            <QuoteLine quote={quote} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={inWatchlist}
            onClick={() => {
              if (inWatchlist) {
                removeFromWatchlist(symbol);
                toast.info(`已從自選股移除：${symbol}`);
              } else {
                addToWatchlist(symbol);
                toast.success(`已加入自選股：${symbol}`);
              }
            }}
            className="btn"
          >
            {inWatchlist ? (
              <BookmarkCheck className="h-4 w-4 text-brand" aria-hidden />
            ) : (
              <Bookmark className="h-4 w-4" aria-hidden />
            )}
            {inWatchlist ? '已自選' : '加入自選'}
          </button>
          {CLOUD_ENABLED && (
            <Link to={`/settings/line?symbol=${encodeURIComponent(symbol)}`} className="btn">
              <Bell className="h-4 w-4" aria-hidden />
              到價提醒
            </Link>
          )}
          <button type="button" onClick={() => trade()} className="btn btn-primary">
            <Plus className="h-4 w-4" aria-hidden />
            記一筆
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr]">
          <section className="card min-w-0">
            <div className="card-header flex-wrap">
              <div>
                <h2 className="section-title">走勢</h2>
                <p className="section-hint">箭頭是你的買賣，圓點是配息</p>
              </div>
              <ResolutionSegment value={resolution} onChange={setResolution} />
            </div>
            <div className="card-body pt-3 sm:pt-4">
              {bundle.isLoading ? (
                <Skeleton className="h-[480px] w-full" />
              ) : bundle.data && bundle.data.candles.length > 0 ? (
                <Suspense fallback={<Skeleton className="h-[480px] w-full" />}>
                  <StockChart
                    symbol={symbol}
                    name={name}
                    quote={quote}
                    data={bundle.data.candles}
                    resolution={resolution}
                    onResolutionChange={setResolution}
                    fiftyTwoWeekHigh={quote?.fiftyTwoWeekHigh}
                    fiftyTwoWeekLow={quote?.fiftyTwoWeekLow}
                    markers={markers}
                    watchlist={watchlist}
                    onSelectSymbol={(s) => navigate(`/stock/${encodeURIComponent(s)}`)}
                  />
                </Suspense>
              ) : (
                <p className="py-16 text-center text-sm text-slate-500 dark:text-zinc-400">
                  抓不到 {symbol} 的走勢。代號正確的話，請稍後再試。
                </p>
              )}
            </div>
          </section>

        {/* 手機依序是走勢、持股、其他；桌機持股固定在右欄 */}
        <aside className="space-y-5 sm:space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <HoldingCard symbol={symbol} holding={holding} quote={quote} stats={stats} onTrade={trade} />
          <QuoteCard quote={quote} />
        </aside>

        <div className="min-w-0 space-y-5 sm:space-y-6">
          {daily.data && daily.data.candles.length > 1 && (
            <ReturnsCard candles={daily.data.candles} />
          )}
          <TradesCard
            symbol={symbol}
            txns={mine}
            currency={quote?.currency ?? 'USD'}
            onEdit={(t) => trade(t.type, t)}
          />
          {(dividends.length > 0 || splits.length > 0) && (
            <EventsCard
              dividends={dividends}
              splits={splits}
              currency={quote?.currency ?? 'USD'}
              stats={stats}
            />
          )}
        </div>
      </div>

      <QuickTradeModal
        key={dialog?.edit?.id ?? dialog?.type ?? 'closed'}
        isOpen={dialog !== null}
        onClose={() => setDialog(null)}
        initialSymbol={symbol}
        initialType={dialog?.type}
        editTransaction={dialog?.edit}
      />
    </div>
  );
}

function ReturnsCard({ candles }: { candles: Candle[] }) {
  const returns = useMemo(() => priceReturns(candles), [candles]);
  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="section-title">過去漲跌幅</h2>
          <p className="section-hint">只看股價，不含股利</p>
        </div>
      </div>
      <dl className="grid gap-x-4 gap-y-4 px-4 pb-5 pt-3 sm:px-6 grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))]">
        {returns.map(({ label, value }) => (
          <div key={label}>
            <dt className="label-caps">{label}</dt>
            <dd
              className={cn(
                'num mt-0.5 font-num text-base font-bold',
                value == null ? 'text-slate-400 dark:text-zinc-500' : changeColor(value),
              )}
            >
              {value == null ? '—' : formatPercent(value)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Row({ label, children, tone }: { label: ReactNode; children: ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-sm text-slate-500 dark:text-zinc-400">{label}</dt>
      <dd
        className={cn(
          'num text-right font-num text-sm font-semibold',
          tone ?? 'text-slate-900 dark:text-zinc-100',
        )}
      >
        {children}
      </dd>
    </div>
  );
}

function HoldingCard({
  symbol,
  holding,
  quote,
  stats,
  onTrade,
}: {
  symbol: string;
  holding?: Holding;
  quote?: Quote;
  stats: DividendStats;
  onTrade: (type: TransactionType) => void;
}) {
  if (!holding) {
    return (
      <section className="card card-body">
        <h2 className="section-title">我的持股</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
          帳本裡沒有 {symbol}。記下買進後，這裡會顯示成本與損益。
        </p>
      </section>
    );
  }

  const currency = quote?.currency ?? 'USD';
  const cost = holding.shares * holding.avgCost;
  const value = quote ? holding.shares * quote.price : null;
  const gain = value == null ? null : value - cost;
  const annual = estimateAnnualIncome(stats.trailing12mPerShare, holding.shares);

  return (
    <section className="card card-body">
      <h2 className="section-title">我的持股</h2>
      {gain != null && (
        <p className={cn('num mt-2 font-num text-2xl font-bold', changeColor(gain))}>
          {formatCurrency(gain, currency, { signed: true, digits: currency === 'TWD' ? 0 : 2 })}
          <span className="ml-2 text-sm font-semibold">
            {cost > 0 && formatPercent((gain / cost) * 100)}
          </span>
        </p>
      )}
      <dl className="mt-4 space-y-2.5">
        <Row label="股數">{formatShares(holding.shares)}</Row>
        <Row label="均價">{formatNumber(holding.avgCost)}</Row>
        {value != null && <Row label="市值">{formatNumber(value, currency === 'TWD' ? 0 : 2)}</Row>}
        {stats.totalIncome > 0 && (
          <Row label={`領過的股利（${stats.paidEventCount} 次）`}>
            {formatNumber(stats.totalIncome)}
          </Row>
        )}
        {annual > 0 && (
          <Row label="一年約領">
            {formatNumber(annual)}
            {cost > 0 && (
              <span className="ml-1 font-normal text-slate-500 dark:text-zinc-400">
                （成本的 {formatNumber((annual / cost) * 100)}%）
              </span>
            )}
          </Row>
        )}
      </dl>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => onTrade('BUY')} className="btn">
          買進
        </button>
        <button type="button" onClick={() => onTrade('SELL')} className="btn">
          賣出
        </button>
      </div>
    </section>
  );
}

function QuoteCard({ quote }: { quote?: Quote }) {
  const n = (v?: number) => (v == null ? '—' : formatNumber(v));
  return (
    <section className="card card-body">
      <h2 className="section-title">報價</h2>
      <dl className="mt-3 space-y-2.5">
        <Row label="開盤">{n(quote?.open)}</Row>
        <Row label="昨收">{n(quote?.previousClose)}</Row>
        <Row label="成交量">{formatLarge(quote?.volume)}</Row>
        <Row label="平均成交量">{formatLarge(quote?.avgVolume)}</Row>
        {quote?.marketCap != null && <Row label="市值">{formatLarge(quote.marketCap)}</Row>}
      </dl>
      <div className="mt-5 space-y-4">
        <div>
          <p className="label-caps mb-1.5">今日高低</p>
          <RangeBar low={quote?.dayLow} high={quote?.dayHigh} value={quote?.price} />
        </div>
        <div>
          <p className="label-caps mb-1.5">一年內高低</p>
          <RangeBar
            low={quote?.fiftyTwoWeekLow}
            high={quote?.fiftyTwoWeekHigh}
            value={quote?.price}
          />
        </div>
      </div>
    </section>
  );
}

function TradesCard({
  symbol,
  txns,
  currency,
  onEdit,
}: {
  symbol: string;
  txns: Transaction[];
  currency: string;
  onEdit: (t: Transaction) => void;
}) {
  return (
    <section className="card overflow-hidden">
      <div className="card-header pb-3">
        <div>
          <h2 className="section-title">我的紀錄</h2>
          {txns.length > TRADES_SHOWN && (
            <p className="section-hint">
              最近 {TRADES_SHOWN} 筆，共 {txns.length} 筆
            </p>
          )}
        </div>
        {txns.length > 0 && (
          <Link to="/transactions" className="btn">
            全部紀錄
          </Link>
        )}
      </div>
      {txns.length === 0 ? (
        <p className="px-4 pb-6 text-sm text-slate-500 dark:text-zinc-400 sm:px-6">
          還沒有 {symbol} 的買賣或股利紀錄。
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-zinc-800 dark:border-zinc-800">
          {txns.slice(0, TRADES_SHOWN).map((t) => {
            const flow = cashFlow(t);
            return (
              <li key={t.id} className="flex items-center gap-3 py-2.5 pl-4 pr-2 sm:pl-6 sm:pr-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    {TRANSACTION_TYPE_LABEL[t.type]}
                    <span className="num ml-2 font-num font-normal text-slate-500 dark:text-zinc-400">
                      {t.tradedAt}
                    </span>
                  </p>
                  <p className="num font-num text-xs text-slate-500 dark:text-zinc-400">
                    {quantityText(t)}
                    {flow != null && ` × ${formatNumber(t.price, t.type === 'DIVIDEND' ? 4 : 2)}`}
                  </p>
                </div>
                <div className="num shrink-0 text-right font-num text-sm">
                  {flow != null && (
                    <p className="font-semibold text-slate-900 dark:text-zinc-100">
                      {formatCurrency(flow, currency, { signed: true })}
                    </p>
                  )}
                  {t.type === 'SELL' && t.realizedGainLoss != null && (
                    <p className={cn('text-xs font-semibold', changeColor(t.realizedGainLoss))}>
                      損益 {formatCurrency(t.realizedGainLoss, currency, { signed: true })}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onEdit(t)}
                  className="btn-icon"
                  aria-label={`修改 ${t.tradedAt} ${TRANSACTION_TYPE_LABEL[t.type]}`}
                >
                  <Pencil className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function EventsCard({
  dividends,
  splits,
  currency,
  stats,
}: {
  dividends: DividendEvent[];
  splits: SplitEvent[];
  currency: string;
  stats: DividendStats;
}) {
  const income = new Map(stats.rows.map((r) => [r.date, r]));
  const rows = [
    ...dividends.map((d) => ({ date: d.date, dividend: d })),
    ...splits.map((s) => ({ date: s.date, split: s })),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 10);

  return (
    <section className="card overflow-hidden">
      <div className="card-header pb-3">
        <div>
          <h2 className="section-title">配息與分割</h2>
          <p className="section-hint">最近 {rows.length} 次；右邊是依除息日前持股算出你領到的稅前金額</p>
        </div>
      </div>
      <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-zinc-800 dark:border-zinc-800">
        {rows.map((r) => {
          const got = 'dividend' in r ? income.get(r.date) : undefined;
          return (
            <li
              key={`${r.date}-${'split' in r}`}
              className="num flex items-baseline gap-4 px-4 py-2.5 font-num text-sm sm:px-6"
            >
              <span className="w-24 shrink-0 text-slate-500 dark:text-zinc-400">{r.date}</span>
              <span className="flex-1 text-slate-900 dark:text-zinc-100">
                {'dividend' in r
                  ? `每股 ${formatNumber(r.dividend.amount, 4)}`
                  : `分割，${r.split.denominator} 股變 ${r.split.numerator} 股`}
              </span>
              {got && (
                <span className="font-semibold text-slate-900 dark:text-zinc-100">
                  {formatCurrency(got.income, currency, { signed: true })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
