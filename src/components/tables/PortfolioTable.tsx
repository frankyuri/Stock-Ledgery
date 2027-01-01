import { useMemo, useState } from 'react';
import {
  type ColumnDef,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowUp,
  ArrowDown,
  PlusCircle,
  MinusCircle,
  Search,
  Download,
} from 'lucide-react';
import { todayISO } from '@/lib/date';
import type { ValuedHolding } from '@/lib/portfolioValue';
import type { TransactionType } from '@/types/stock';
import {
  changeColor,
  formatCurrency,
  formatNumber,
  formatPercent,
  formatShares,
  formatTotal,
} from '@/lib/format';
import { cn } from '@/lib/cn';
import { QuickTradeModal } from '@/components/modals/QuickTradeModal';
import { useToast } from '@/lib/toast';

interface Props {
  data: ValuedHolding[];
  /** 市值與損益的換算幣別 */
  base: string;
}

export function PortfolioTable({ data, base }: Props) {
  const [sorting, setSorting] = useState<SortingState>([
    { id: 'valueBase', desc: true },
  ]);
  const [filter, setFilter] = useState('');
  const [tradeTarget, setTradeTarget] = useState<{ symbol: string; type: TransactionType } | null>(null);

  const navigate = useNavigate();
  const toast = useToast();

  function exportCSV() {
    if (data.length === 0) return;
    const headers = ['代號', '標的名稱', '持有股數', '平均成本', '目前現價', '今日漲跌幅', '市值', '未實現損益', '報酬率', '幣別', `市值(${base})`, `損益(${base})`, '佔比'];
    const rows = data.map((h) => [
      h.symbol,
      `"${h.name.replace(/"/g, '""')}"`,
      h.shares,
      h.avgCost,
      h.price,
      `${h.changePercent}%`,
      h.marketValue,
      h.gainLoss,
      `${h.gainLossPercent}%`,
      h.currency,
      h.valueBase.toFixed(2),
      h.gainBase.toFixed(2),
      `${h.weight.toFixed(2)}%`,
    ]);
    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portfolio-holdings-${todayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('已匯出持股明細 CSV');
  }

  const columns = useMemo<ColumnDef<ValuedHolding>[]>(() => {
    const list: ColumnDef<ValuedHolding>[] = [
      {
        accessorKey: 'symbol',
        header: '標的',
        cell: (ctx) => (
          <div className="flex flex-col">
            <Link
              to={`/stock/${encodeURIComponent(ctx.row.original.symbol)}`}
              onClick={(e) => e.stopPropagation()}
              className="self-start font-bold text-ink hover:underline dark:text-zinc-100"
            >
              {ctx.row.original.symbol}
            </Link>
            <span className="text-xs text-ink-mute dark:text-zinc-400 truncate max-w-[200px]">
              {ctx.row.original.name}
            </span>
          </div>
        ),
      },
      {
        accessorKey: 'shares',
        header: '股數與均價',
        cell: (ctx) => (
          <div className="num flex flex-col font-num">
            <span className="font-medium text-ink dark:text-zinc-100">
              {formatShares(ctx.getValue<number>())}
            </span>
            <span className="text-xs text-ink-mute dark:text-zinc-400">
              {formatCurrency(ctx.row.original.avgCost, ctx.row.original.currency)}
            </span>
          </div>
        ),
      },
      {
        // 現價與今日漲跌放同一格，排序依漲跌幅
        accessorKey: 'changePercent',
        header: '現價與今日',
        cell: (ctx) => (
          <div className="num flex flex-col font-num">
            <span className="font-semibold text-ink dark:text-zinc-100">
              {formatCurrency(ctx.row.original.price, ctx.row.original.currency)}
            </span>
            <span className={cn('text-xs font-semibold', changeColor(ctx.getValue<number>()))}>
              {formatPercent(ctx.getValue<number>())}
            </span>
          </div>
        ),
      },
      {
        accessorKey: 'valueBase',
        header: '市值',
        cell: (ctx) => (
          <span className="num font-num font-bold text-ink dark:text-zinc-100">
            {formatTotal(ctx.getValue<number>(), base)}
          </span>
        ),
      },
      {
        accessorKey: 'weight',
        header: '佔比',
        cell: (ctx) => {
          const weight = ctx.getValue<number>();
          return (
            <div className="ml-auto w-16">
              <span className="num font-num text-xs font-semibold text-ink dark:text-zinc-200">
                {weight.toFixed(1)}%
              </span>
              <div className="mt-1 h-2 w-full bg-slate-100 dark:bg-zinc-800">
                <div className="ticks h-full bg-brand" style={{ width: `${weight}%` }} />
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'gainBase',
        header: '未實現損益',
        cell: (ctx) => {
          const row = ctx.row.original;
          return (
            <div
              className={cn('flex flex-col font-medium num', changeColor(row.gainBase))}
            >
              <span className="font-num font-bold">{formatTotal(row.gainBase, base, true)}</span>
              <span className="text-xs font-semibold">
                {formatPercent(row.gainLossPercent)}
              </span>
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: '操作',
        cell: (ctx) => {
          const sym = ctx.row.original.symbol;
          return (
            <div
              className="flex items-center justify-end gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setTradeTarget({ symbol: sym, type: 'BUY' })}
                className="btn-icon"
                title="加碼買進"
                aria-label={`加碼買進 ${sym}`}
              >
                <PlusCircle className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setTradeTarget({ symbol: sym, type: 'SELL' })}
                className="btn-icon"
                title="賣出"
                aria-label={`賣出 ${sym}`}
              >
                <MinusCircle className="h-4 w-4" />
              </button>
            </div>
          );
        },
      },
    ];
    return list;
  }, [base]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting, globalFilter: filter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });

  return (
    <>
      <div className="card overflow-hidden">
        <div className="card-header flex-wrap gap-3">
          <div>
            <h2 className="section-title">持有 {data.length} 檔</h2>
            <p className="section-hint">單價為原幣，市值與損益換算成 {base}</p>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Filter Search Input */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint dark:text-zinc-500" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                aria-label="篩選持股"
                placeholder="代號或名稱"
                className="input py-1.5 pl-8 pr-3 text-xs w-40 sm:w-52"
              />
            </div>

            {/* Export CSV button */}
            <button
              type="button"
              onClick={exportCSV}
              className="btn text-xs py-1.5 px-3 flex items-center gap-1.5"
              title="匯出持股為 CSV 檔案"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="sr-only sm:not-sr-only">匯出 CSV</span>
            </button>
          </div>
        </div>

        {/* Mobile Touch Cards View (lg:hidden) */}
        <div className="lg:hidden divide-y divide-black/5 dark:divide-white/5">
          {table.getRowModel().rows.map((row) => {
            const h = row.original;
            return (
              <div
                key={row.id}
                onClick={() => navigate(`/stock/${encodeURIComponent(h.symbol)}`)}
                className="p-3.5 transition active:bg-black/[0.04] dark:active:bg-white/5"
              >
                {/* Header row: Symbol, Name, Currency, Quick action */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="font-bold text-base text-ink dark:text-zinc-100">{h.symbol}</span>
                    <span className="text-xs text-ink-mute dark:text-zinc-400 truncate max-w-[130px]">{h.name}</span>
                    <span className="chip text-[10px] shrink-0">{h.currency}</span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setTradeTarget({ symbol: h.symbol, type: 'BUY' })}
                      className="flex h-7 items-center gap-1 rounded-md bg-emerald-50 px-2 text-xs font-semibold text-up hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-400 touch-action-manipulation"
                      title="快速加碼買進"
                    >
                      <PlusCircle className="h-3 w-3" />
                      <span>買</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTradeTarget({ symbol: h.symbol, type: 'SELL' })}
                      className="flex h-7 items-center gap-1 rounded-md bg-rose-50 px-2 text-xs font-semibold text-down hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-400 touch-action-manipulation"
                      title="快速賣出"
                    >
                      <MinusCircle className="h-3 w-3" />
                      <span>賣</span>
                    </button>
                  </div>
                </div>

                {/* Middle row: Price, Day Change, Market Value */}
                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="font-num text-base font-bold text-ink dark:text-zinc-100 num">
                      {formatNumber(h.price)}
                    </span>
                    <span className={cn('font-num text-xs font-semibold num', changeColor(h.changePercent))}>
                      {formatPercent(h.changePercent)}
                    </span>
                  </div>

                  <div className="text-right">
                    <span className="text-xs text-ink-mute dark:text-zinc-400">市值 </span>
                    <span className="font-num text-sm font-bold text-ink dark:text-zinc-100 num">
                      {formatTotal(h.valueBase, base)}
                    </span>
                  </div>
                </div>

                {/* Bottom row: Shares & Avg Cost, Unrealized Gain/Loss */}
                <div className="mt-1.5 flex items-center justify-between text-xs text-ink-mute dark:text-zinc-400">
                  <div className="flex items-center gap-1.5">
                    <span className="font-num num font-medium text-ink-soft dark:text-zinc-300">
                      {formatShares(h.shares)} 股
                    </span>
                    <span>·</span>
                    <span>成本 {formatNumber(h.avgCost)}</span>
                  </div>

                  <div className="flex items-center gap-1.5 font-num font-semibold num">
                    <span className={changeColor(h.gainLoss)}>
                      {formatTotal(h.gainBase, base, true)}
                    </span>
                    <span className={cn(changeColor(h.gainLoss))}>
                      {formatPercent(h.gainLossPercent)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}

          {table.getRowModel().rows.length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-ink-mute dark:text-zinc-500">
              沒有符合篩選條件的持股
            </div>
          )}
        </div>

        {/* Desktop / Tablet Multi-Column Table View (hidden sm:block) */}
        <div className="hidden lg:block overflow-x-auto">
          <table className="table [&_:is(td,th):not(:first-child)]:pl-3 [&_:is(td,th):not(:last-child)]:pr-3">
            <thead>
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => {
                    const sorted = header.column.getIsSorted();
                    const sortable = header.column.getCanSort() && header.id !== 'actions';
                    return (
                      <th
                        key={header.id}
                        aria-sort={
                          sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined
                        }
                        className={cn(header.id !== 'symbol' && 'text-right')}
                      >
                        {sortable ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className={cn(
                              'inline-flex items-center gap-1 hover:text-ink dark:hover:text-zinc-200',
                              sorted && 'font-semibold text-ink dark:text-zinc-100',
                            )}
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            {sorted === 'asc' && <ArrowUp className="h-3 w-3" aria-hidden />}
                            {sorted === 'desc' && <ArrowDown className="h-3 w-3" aria-hidden />}
                          </button>
                        ) : (
                          <span className="sr-only">
                            {flexRender(header.column.columnDef.header, header.getContext())}
                          </span>
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={() =>
                    navigate(`/stock/${encodeURIComponent(row.original.symbol)}`)
                  }
                  className="cursor-pointer"
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className={cell.column.id === 'symbol' ? undefined : 'text-right'}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
              {table.getRowModel().rows.length === 0 && (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-5 py-12 text-center text-sm text-ink-mute dark:text-zinc-500"
                  >
                    沒有符合篩選條件的持股
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quick Trade Modal */}
      {tradeTarget && (
        <QuickTradeModal
          isOpen={!!tradeTarget}
          onClose={() => setTradeTarget(null)}
          initialSymbol={tradeTarget.symbol}
          initialType={tradeTarget.type}
        />
      )}
    </>
  );
}
