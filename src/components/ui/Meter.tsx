import { cn } from '@/lib/cn';

/** 進度條：用刻度表示累積了多少 */
export function Meter({
  percent,
  label,
  tone = 'bg-brand',
  className,
}: {
  percent: number;
  label: string;
  tone?: string;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className={cn('h-3 w-full bg-slate-100 dark:bg-zinc-800', className)}
    >
      <div
        className={cn('ticks h-full transition-[width] duration-300', tone)}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
