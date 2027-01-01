import { changeColor, formatNumber, formatPercent, formatSigned } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { Quote } from '@/types/stock';

/** 現價與今日漲跌 */
export function QuoteLine({ quote }: { quote?: Quote }) {
  if (!quote) return <p className="text-sm text-slate-500 dark:text-zinc-400">讀取報價中…</p>;
  return (
    <p className="num flex flex-wrap items-baseline gap-x-3 font-num">
      <span className="text-3xl font-bold tracking-tight text-slate-900 dark:text-zinc-50 sm:text-4xl">
        {formatNumber(quote.price)}
      </span>
      <span className={cn('text-base font-semibold', changeColor(quote.change))}>
        {formatSigned(quote.change)}（{formatPercent(quote.changePercent)}）
      </span>
      <span className="text-sm text-slate-500 dark:text-zinc-400">{quote.currency}</span>
    </p>
  );
}
