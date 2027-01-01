import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { QuickTradeModal } from '@/components/modals/QuickTradeModal';
import { cn } from '@/lib/cn';
import { changeColor, formatNumber, formatPercent, formatSigned } from '@/lib/format';
import type { Quote } from '@/types/stock';

interface Props {
  data: Quote[];
  onRemove: (symbol: string) => void;
  onSelectSymbol: (symbol: string) => void;
  selectedSymbol?: string;
}

type SortKey = 'symbol' | 'price' | 'changePercent';

const COLUMNS: { key?: SortKey; label: string; right?: boolean }[] = [
  { key: 'symbol', label: '標的' },
  { key: 'price', label: '價格', right: true },
  { key: 'changePercent', label: '今日漲跌', right: true },
  { label: '今日高低' },
];

/** 點一列就在上方圖表顯示 */
export function WatchlistTable({ data, onRemove, onSelectSymbol, selectedSymbol }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({
    key: 'changePercent',
    desc: true,
  });
  const [tradeTarget, setTradeTarget] = useState<string | null>(null);

  const rows = useMemo(() => {
    const sign = sort.desc ? -1 : 1;
    return [...data].sort((a, b) =>
      sort.key === 'symbol'
        ? sign * a.symbol.localeCompare(b.symbol)
        : sign * (a[sort.key] - b[sort.key]),
    );
  }, [data, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'symbol' }));

  const actions = (q: Quote) => (
    <div className="flex items-center justify-end">
      <button
        type="button"
        onClick={() => setTradeTarget(q.symbol)}
        className="btn-icon"
        aria-label={`記一筆 ${q.symbol}`}
        title="記一筆"
      >
        <Plus className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => onRemove(q.symbol)}
        className="btn-icon"
        aria-label={`從自選移除 ${q.symbol}`}
        title="從自選移除"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );

  const identity = (q: Quote) => (
    <div className="relative min-w-0">
      {selectedSymbol === q.symbol && (
        <span
          aria-hidden
          className="absolute -left-4 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent sm:-left-6"
        />
      )}
      <Link
        to={`/stock/${encodeURIComponent(q.symbol)}`}
        onClick={(e) => e.stopPropagation()}
        className="font-semibold text-slate-900 hover:text-brand dark:text-zinc-100"
      >
        {q.symbol}
      </Link>
      <span className="block max-w-[14rem] truncate text-xs text-slate-500 dark:text-zinc-400">
        {q.name}
      </span>
    </div>
  );

  return (
    <>
      <ul className="divide-y divide-slate-100 dark:divide-zinc-800 sm:hidden">
        {rows.map((q) => (
          <li
            key={q.symbol}
            onClick={() => onSelectSymbol(q.symbol)}
            className="flex items-center gap-2 py-2.5 pl-4 pr-2"
          >
            <div className="min-w-0 flex-1">{identity(q)}</div>
            <div className="num shrink-0 text-right font-num">
              <p className="font-semibold text-slate-900 dark:text-zinc-100">
                {formatNumber(q.price)}
              </p>
              <p className={cn('text-xs font-semibold', changeColor(q.change))}>
                {formatPercent(q.changePercent)}
              </p>
            </div>
            <div onClick={(e) => e.stopPropagation()}>{actions(q)}</div>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto sm:block">
        <table className="table">
          <thead>
            <tr>
              {COLUMNS.map(({ key, label, right }) => (
                <th
                  key={label}
                  className={cn(right && 'text-right')}
                  aria-sort={
                    key && sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined
                  }
                >
                  {key ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(key)}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-zinc-100"
                    >
                      {label}
                      {sort.key === key &&
                        (sort.desc ? (
                          <ArrowDown className="h-3 w-3" aria-hidden />
                        ) : (
                          <ArrowUp className="h-3 w-3" aria-hidden />
                        ))}
                    </button>
                  ) : (
                    label
                  )}
                </th>
              ))}
              <th aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {rows.map((q) => (
              <tr key={q.symbol} onClick={() => onSelectSymbol(q.symbol)} className="cursor-pointer">
                <td>{identity(q)}</td>
                <td className="num text-right font-num">
                  <span className="font-semibold text-slate-900 dark:text-zinc-100">
                    {formatNumber(q.price)}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-zinc-400">
                    {q.currency}
                  </span>
                </td>
                <td className={cn('num text-right font-num font-semibold', changeColor(q.change))}>
                  {formatPercent(q.changePercent)}
                  <span className="block text-xs font-medium">{formatSigned(q.change)}</span>
                </td>
                <td>
                  <RangeBar low={q.dayLow} high={q.dayHigh} value={q.price} className="w-36" />
                </td>
                <td onClick={(e) => e.stopPropagation()}>{actions(q)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {tradeTarget && (
        <QuickTradeModal isOpen onClose={() => setTradeTarget(null)} initialSymbol={tradeTarget} />
      )}
    </>
  );
}

/** 一段價格區間，橘色刻度是現在的位置 */
export function RangeBar({
  low,
  high,
  value,
  className,
}: {
  low?: number;
  high?: number;
  value?: number;
  className?: string;
}) {
  if (low == null || high == null || value == null || high <= low) {
    return <span className="text-slate-500 dark:text-zinc-400">—</span>;
  }
  const pct = Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100));
  return (
    <div className={className}>
      <div className="relative h-2.5">
        <div className="ticks h-full bg-slate-200 dark:bg-zinc-700" />
        <span
          aria-hidden
          className="absolute -top-0.5 h-3.5 w-[3px] -translate-x-1/2 rounded-full bg-accent"
          style={{ left: `${pct}%` }}
        />
      </div>
      <div className="num mt-1 flex justify-between font-num text-xs text-slate-500 dark:text-zinc-400">
        <span>{formatNumber(low)}</span>
        <span>{formatNumber(high)}</span>
      </div>
    </div>
  );
}
