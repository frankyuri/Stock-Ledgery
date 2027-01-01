import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { UpcomingExDividends } from '@/components/dividends/UpcomingExDividends';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';
import { EmptyState } from '@/components/ui/EmptyState';
import { MetricStrip } from '@/components/ui/MetricStrip';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';
import type { HoldingDividendAnalysis } from '@/lib/dividendForecast';
import { formatCurrency, formatNumber, formatShares, formatTotal } from '@/lib/format';
import { useCurrency } from '@/lib/hooks/useCurrency';
import { useDividendOverview } from '@/lib/hooks/useDividendOverview';
import { analyzeSecondGenNHI, type SecondGenNHIReport } from '@/lib/taxAnalytics';
import { useStockStore } from '@/store/useStockStore';

const FREQUENCY_LABEL: Record<HoldingDividendAnalysis['payoutFrequency'], string> = {
  MONTHLY: '月配',
  QUARTERLY: '季配',
  SEMI_ANNUAL: '半年配',
  ANNUAL: '年配',
  UNKNOWN: '未定',
};

const HISTORY_PAGE = 12;

export function Dividends() {
  const hasHoldings = useStockStore((s) => s.holdings.length > 0);
  const { baseCurrency } = useCurrency();
  const { overview, query } = useDividendOverview(baseCurrency);
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE);

  const nhiReport = useMemo(
    () => (overview ? analyzeSecondGenNHI(overview.items) : null),
    [overview],
  );

  const currencyOf = useMemo(
    () => new Map(overview?.items.map((i) => [i.symbol, i.currency]) ?? []),
    [overview],
  );

  const history = useMemo(
    () =>
      (overview?.items ?? [])
        .flatMap((item) =>
          item.stats.rows.map((row) => ({
            ...row,
            symbol: item.symbol,
            currency: item.currency,
          })),
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [overview],
  );

  const activeMonth = useMemo(() => {
    if (!overview) return null;
    const current = new Date().getMonth() + 1;
    return (
      overview.monthlyForecast.find((m) => m.month === selectedMonth) ??
      overview.monthlyForecast.find((m) => m.month >= current && m.projectedIncome > 0) ??
      overview.monthlyForecast.find((m) => m.projectedIncome > 0) ??
      overview.monthlyForecast[0]
    );
  }, [overview, selectedMonth]);

  const header = (
    <PageHeader title="股利" hint="依過去配息推估未來 12 個月會領到多少，並對照你的買進成本。">
      <CurrencyToggle className="md:hidden" />
      {hasHoldings && (
        <button
          type="button"
          onClick={() => query.refetch()}
          disabled={query.isLoading || query.isRefetching}
          className="btn-icon"
          aria-label="重新整理配息資料"
        >
          <RefreshCw className={cn('h-4 w-4', query.isRefetching && 'animate-spin')} />
        </button>
      )}
    </PageHeader>
  );

  if (!hasHoldings) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          title="有持股之後才能推估股利"
          actions={
            <Link to="/transactions" className="btn btn-primary">
              新增交易
            </Link>
          }
        >
          記下買進紀錄後，這裡會列出每月預估入帳、殖利率與過去領過的股利。
        </EmptyState>
      </div>
    );
  }

  if (!overview || !activeMonth) {
    return (
      <div className="space-y-6">
        {header}
        {query.isLoading ? (
          <Skeleton className="h-80 w-full rounded-2xl" />
        ) : (
          <p className="card px-6 py-14 text-center text-sm text-slate-500 dark:text-zinc-400">
            目前抓不到配息資料，請稍後按右上角重新整理。
          </p>
        )}
      </div>
    );
  }

  const maxMonthly = Math.max(...overview.monthlyForecast.map((m) => m.projectedIncome), 1);
  const money = (v: number) => formatTotal(v, baseCurrency);

  return (
    <div className="space-y-5 sm:space-y-6">
      {header}

      <MetricStrip
        items={[
          {
            label: '預估全年股利',
            value: money(overview.totalAnnualIncome),
            hint: '稅前，依近一年配息推估',
          },
          { label: '平均每月', value: money(overview.avgMonthlyIncome) },
          {
            label: '現價殖利率',
            value: `${overview.weightedCurrentYield}%`,
            hint: '全年股利 ÷ 目前市值',
          },
          {
            label: '成本殖利率',
            value: `${overview.weightedYieldOnCost}%`,
            hint: '全年股利 ÷ 買進成本',
          },
          {
            label: '歷年累計',
            value: money(overview.totalHistoricalDividends),
            hint: '依除息日當時的持股計算',
          },
        ]}
      />

      {nhiReport && <NhiNotice report={nhiReport} />}

      <UpcomingExDividends />

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="section-title">未來 12 個月預估入帳</h2>
            <p className="section-hint">點選月份看是哪幾檔配息</p>
          </div>
        </div>
        <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <div className="flex h-56 items-stretch gap-1 sm:gap-2">
            {overview.monthlyForecast.map((m) => {
              const active = m.month === activeMonth.month;
              return (
                <button
                  type="button"
                  key={m.month}
                  onClick={() => setSelectedMonth(m.month)}
                  aria-pressed={active}
                  aria-label={`${m.monthLabel}，預估 ${money(m.projectedIncome)}`}
                  title={money(m.projectedIncome)}
                  className="group flex min-w-0 flex-1 flex-col rounded-lg pt-1"
                >
                  <span className="flex flex-1 items-end border-b border-slate-200 dark:border-zinc-700">
                    <span
                      className={cn(
                        'ticks block w-full transition-colors',
                        active
                          ? 'bg-brand'
                          : 'bg-brand/40 group-hover:bg-brand/70',
                      )}
                      style={{
                        height:
                          m.projectedIncome > 0
                            ? `${Math.max(3, (m.projectedIncome / maxMonthly) * 100)}%`
                            : 0,
                      }}
                    />
                  </span>
                  <span
                    className={cn(
                      'num mt-2 font-num text-xs',
                      active
                        ? 'font-bold text-slate-900 dark:text-zinc-100'
                        : 'text-slate-500 dark:text-zinc-400',
                    )}
                  >
                    {m.month}
                    <span className="hidden sm:inline">月</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="min-w-0">
            <p className="text-sm text-slate-500 dark:text-zinc-400">{activeMonth.monthLabel}預估</p>
            <p className="num mt-0.5 font-num text-2xl font-bold text-slate-900 dark:text-zinc-100">
              {money(activeMonth.projectedIncome)}
            </p>
            {activeMonth.holdings.length > 0 ? (
              <ul className="mt-4 divide-y divide-slate-100 dark:divide-zinc-800">
                {activeMonth.holdings.map((h) => (
                  <li key={h.symbol} className="flex items-baseline justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <Link
                        to={`/stock/${encodeURIComponent(h.symbol)}`}
                        className="text-sm font-bold text-slate-900 hover:text-brand dark:text-zinc-100"
                      >
                        {h.symbol}
                      </Link>
                      <span className="num block font-num text-xs text-slate-500 dark:text-zinc-400">
                        {formatShares(h.shares)} 股 × {formatNumber(h.amountPerShare, 4)}
                      </span>
                    </span>
                    <span className="num shrink-0 font-num text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      {formatCurrency(h.estimatedIncome, currencyOf.get(h.symbol) ?? baseCurrency)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm text-slate-500 dark:text-zinc-400">這個月沒有預計配息。</p>
            )}
          </div>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="card-header pb-3">
          <div>
            <h2 className="section-title">各檔殖利率</h2>
            <p className="section-hint">金額為原幣，依全年股利由高到低</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>標的</th>
                <th className="text-right">股數</th>
                <th className="text-right">現價與均價</th>
                <th className="text-right">近一年每股</th>
                <th className="text-right">現價殖利率</th>
                <th className="text-right">成本殖利率</th>
                <th className="text-right">預估全年</th>
              </tr>
            </thead>
            <tbody>
              {overview.items.map((item) => {
                const nhi = nhiReport?.items.find((n) => n.symbol === item.symbol);
                return (
                  <tr key={item.symbol}>
                    <td>
                      <Link
                        to={`/stock/${encodeURIComponent(item.symbol)}`}
                        className="font-bold text-slate-900 hover:text-brand dark:text-zinc-100"
                      >
                        {item.symbol}
                      </Link>
                      {(nhi?.isTriggered || nhi?.isNearLimit) && (
                        <span className="ml-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                          {nhi.isTriggered ? '會扣健保費' : '接近健保費門檻'}
                        </span>
                      )}
                      <span className="block max-w-[10rem] truncate text-xs text-slate-500 dark:text-zinc-400">
                        {item.name}
                      </span>
                    </td>
                    <td className="num text-right">{formatShares(item.shares)}</td>
                    <td className="num text-right">
                      {formatCurrency(item.currentPrice, item.currency)}
                      <span className="block text-xs text-slate-500 dark:text-zinc-400">
                        均價 {formatNumber(item.avgCost)}
                      </span>
                    </td>
                    <td className="num text-right">
                      {formatNumber(item.trailing12mPerShare, 4)}
                      <span className="block text-xs text-slate-500 dark:text-zinc-400">
                        {FREQUENCY_LABEL[item.payoutFrequency]}
                      </span>
                    </td>
                    <td className="num text-right">
                      {item.currentYield > 0 ? `${item.currentYield}%` : '—'}
                    </td>
                    <td className="num text-right">
                      {item.yieldOnCost > 0 ? `${item.yieldOnCost}%` : '—'}
                    </td>
                    <td className="num text-right font-semibold text-slate-900 dark:text-zinc-100">
                      {formatCurrency(item.estimatedAnnualIncome, item.currency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="card-header pb-3">
          <div>
            <h2 className="section-title">歷年配息</h2>
            <p className="section-hint">
              用除息日前的持股乘上每股股利，稅前金額，共 {history.length} 筆
            </p>
          </div>
        </div>
        {history.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>除息日</th>
                    <th>標的</th>
                    <th className="text-right">當時持股</th>
                    <th className="text-right">每股</th>
                    <th className="text-right">股利</th>
                  </tr>
                </thead>
                <tbody>
                  {history.slice(0, historyLimit).map((log) => (
                    <tr key={`${log.symbol}-${log.date}`}>
                      <td className="num">{log.date}</td>
                      <td className="font-bold text-slate-900 dark:text-zinc-100">{log.symbol}</td>
                      <td className="num text-right">{formatShares(log.shares)}</td>
                      <td className="num text-right">{formatNumber(log.amount, 4)}</td>
                      <td className="num text-right font-semibold text-slate-900 dark:text-zinc-100">
                        {formatCurrency(log.income, log.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {history.length > historyLimit && (
              <div className="border-t border-slate-100 p-3 text-center dark:border-zinc-800">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setHistoryLimit((n) => n + HISTORY_PAGE * 2)}
                >
                  再顯示 {Math.min(HISTORY_PAGE * 2, history.length - historyLimit)} 筆
                </button>
              </div>
            )}
          </>
        ) : (
          <p className="px-6 pb-8 pt-4 text-sm text-slate-500 dark:text-zinc-400">
            從你第一筆買進到現在，還沒有遇到除息。
          </p>
        )}
      </section>
    </div>
  );
}

function NhiNotice({ report }: { report: SecondGenNHIReport }) {
  const { triggeredCount, nearLimitCount, totalAnnualTax } = report;
  if (triggeredCount === 0 && nearLimitCount === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-100/70 px-4 py-3 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
      <p className="min-w-0 flex-1">
        {triggeredCount > 0 && (
          <>
            有 {triggeredCount} 檔單次股利達 NT$ 20,000，會被扣 2.11% 補充保費，全年約{' '}
            <strong className="num">{formatTotal(totalAnnualTax, 'TWD')}</strong>。
          </>
        )}
        {nearLimitCount > 0 && <>{nearLimitCount} 檔接近門檻（NT$ 16,000 以上）。</>}
      </p>
      <Link to="/tax" className="shrink-0 font-semibold underline underline-offset-4">
        看稅務試算
      </Link>
    </div>
  );
}
