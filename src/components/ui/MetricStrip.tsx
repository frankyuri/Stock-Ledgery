import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface Metric {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** 數值顏色，例如 text-up */
  tone?: string;
}

/** 一組並列的數字，用細線分隔而不是一格一張卡片。欄數看容器寬度決定（index.css 的 .metrics） */
export function MetricStrip({ items, className }: { items: Metric[]; className?: string }) {
  return (
    <div className={cn('metrics card overflow-hidden', className)}>
      <dl data-count={items.length}>
        {items.map((m) => (
          <div key={m.label} className="min-w-0 px-4 py-3.5 sm:px-5 sm:py-4">
            <dt className="label-caps truncate">{m.label}</dt>
            <dd
              className={cn(
                'num mt-1 font-num text-lg font-bold sm:text-xl',
                m.tone ?? 'text-slate-900 dark:text-zinc-100',
              )}
            >
              {m.value}
            </dd>
            {m.hint && (
              <dd className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">{m.hint}</dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}
