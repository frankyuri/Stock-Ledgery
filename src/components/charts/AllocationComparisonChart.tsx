import { cn } from '@/lib/cn';
import type { PositionDriftInfo } from '@/lib/rebalanceAnalytics';

const STATUS = {
  OVERWEIGHT: '太多',
  UNDERWEIGHT: '太少',
  BALANCED: '符合目標',
} as const;

/** 每檔一條刻度表示目前比重，橘色直線是目標位置 */
export function AllocationComparisonChart({ drifts }: { drifts: PositionDriftInfo[] }) {
  const max = Math.min(
    100,
    Math.ceil(Math.max(20, ...drifts.flatMap((d) => [d.actualWeight, d.targetWeight])) / 10) * 10 + 5,
  );

  return (
    <div>
      <ul className="space-y-5">
        {drifts.map((d) => (
          <li key={d.symbol}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-sm">
              <span className="min-w-0 truncate">
                <span className="font-semibold text-slate-900 dark:text-zinc-100">{d.symbol}</span>
                <span className="ml-2 text-slate-500 dark:text-zinc-400">{d.name}</span>
              </span>
              <span className="num font-num text-slate-600 dark:text-zinc-400">
                <span className="font-semibold text-slate-900 dark:text-zinc-100">
                  {d.actualWeight}%
                </span>{' '}
                / 目標 {d.targetWeight}%
                <span
                  className={cn(
                    'ml-3 inline-block w-24 text-right',
                    d.status !== 'BALANCED' && 'font-semibold text-slate-900 dark:text-zinc-100',
                  )}
                >
                  {STATUS[d.status]}
                  {d.status !== 'BALANCED' && ` ${d.drift > 0 ? '+' : ''}${d.drift}%`}
                </span>
              </span>
            </div>
            <div className="relative mt-1.5 h-4 bg-slate-100 dark:bg-zinc-800">
              <div
                className={cn(
                  'ticks h-full bg-brand',
                  d.status === 'BALANCED' && 'opacity-60',
                )}
                style={{ width: `${Math.min(100, (d.actualWeight / max) * 100)}%` }}
              />
              <span
                aria-hidden
                className="absolute -inset-y-1 w-[3px] bg-accent"
                style={{ left: `calc(${Math.min(100, (d.targetWeight / max) * 100)}% - 1.5px)` }}
              />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-5 flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
        <span aria-hidden className="inline-block h-3.5 w-[3px] bg-accent" />
        橘線是目標比重
      </p>
    </div>
  );
}
