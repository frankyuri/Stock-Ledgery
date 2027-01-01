import { useMemo } from 'react';
import { ComparisonChart } from '@/components/charts/ComparisonChart';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';
import { changeColor, formatPercent, formatTotal } from '@/lib/format';
import { usePerformance } from '@/lib/hooks/usePerformance';
import { rateOnOrBefore } from '@/lib/performance';
import type { ReturnPoint } from '@/lib/riskAnalytics';

/** 依帳本每一筆進出算出的實際報酬，不是用目前持股回推 */
export function ActualReturnCard({
  base,
  benchmark,
  benchmarkLabel,
}: {
  base: string;
  benchmark: string;
  benchmarkLabel: string;
}) {
  const { performance, benchmark: closes, isLoading, isError } = usePerformance(base, benchmark);

  const chart = useMemo<ReturnPoint[]>(() => {
    if (!performance || performance.points.length < 2) return [];
    const start = closes ? rateOnOrBefore(closes, performance.points[0].time) : undefined;
    return performance.points.map((p) => {
      const close = closes && start ? rateOnOrBefore(closes, p.time) : undefined;
      return {
        time: p.time,
        portfolio: p.twr,
        benchmark: close && start ? (close / start - 1) * 100 : 0,
        drawdown: 0,
      };
    });
  }, [performance, closes]);

  const last = performance?.points[performance.points.length - 1];
  const benchmarkReturn = chart[chart.length - 1]?.benchmark;

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="section-title">你的實際報酬</h2>
          <p className="section-hint">
            {performance?.from ? `從 ${performance.from} 第一筆交易算起` : '從第一筆交易算起'}
            ，含股利與費用，換算成 {base}
          </p>
        </div>
      </div>
      {isLoading ? (
        <div className="card-body">
          <Skeleton className="h-[34rem] w-full rounded-xl lg:h-[21rem]" />
        </div>
      ) : !performance || !last || isError ? (
        <p className="card-body text-sm text-slate-500 dark:text-zinc-400">
          目前抓不到歷史股價，無法計算實際報酬。
        </p>
      ) : (
        <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-1">
            <Item
              label="資金加權年報酬"
              value={performance.xirr}
              hint="算進每次投入的時間與金額，代表你的錢實際成長多快"
            />
            <Item
              label="時間加權累積報酬"
              value={performance.twr}
              hint={
                performance.twrAnnualized != null
                  ? `每年約 ${formatPercent(performance.twrAnnualized)}，不受投入金額影響`
                  : '不受投入金額影響，適合和大盤比'
              }
            />
            {benchmarkReturn != null && closes && (
              <Item
                label={`同期間 ${benchmarkLabel}`}
                value={benchmarkReturn}
                hint="指數漲跌，不含股利"
              />
            )}
            <div>
              <dt className="text-xs text-slate-500 dark:text-zinc-400">淨投入 → 目前市值</dt>
              <dd className="num mt-1 font-num text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {formatTotal(last.invested, base)} → {formatTotal(last.value, base)}
              </dd>
            </div>
          </dl>
          <div className="min-w-0">
            {chart.length > 1 && (
              <ComparisonChart data={chart} benchmarkLabel={benchmarkLabel} height={300} />
            )}
          </div>
          {performance.missing.length > 0 && (
            <p className="text-xs text-amber-800 dark:text-amber-200 lg:col-span-2">
              {performance.missing.join('、')} 沒有歷史股價，沒有計入。
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function Item({ label, value, hint }: { label: string; value: number | null; hint: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500 dark:text-zinc-400">{label}</dt>
      <dd
        className={cn(
          'num mt-1 font-num text-2xl font-semibold',
          value == null ? 'text-slate-900 dark:text-zinc-100' : changeColor(value),
        )}
      >
        {value == null ? '—' : formatPercent(value)}
      </dd>
      <dd className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
        {value == null ? '持有滿 30 天後開始計算' : hint}
      </dd>
    </div>
  );
}
