import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { todayISO } from '@/lib/date';
import { formatNumber, formatShares, formatTotal } from '@/lib/format';
import { isTaiwanSymbol } from '@/lib/fx';
import { useTwMarket } from '@/lib/hooks/useTwMarket';
import { useStockStore } from '@/store/useStockStore';

const KIND: Record<string, string> = { 息: '除息', 權: '除權', 權息: '除權息' };

/** 證交所與櫃買中心公告的除權息日程，只列持有或自選的台股 */
export function UpcomingExDividends() {
  const holdings = useStockStore((s) => s.holdings);
  const watchlist = useStockStore((s) => s.watchlist);
  const market = useTwMarket();

  const shares = useMemo(() => new Map(holdings.map((h) => [h.symbol, h.shares])), [holdings]);
  const tracked = useMemo(
    () => new Set([...shares.keys(), ...watchlist].filter(isTaiwanSymbol)),
    [shares, watchlist],
  );
  if (!market || tracked.size === 0) return null;

  const today = todayISO();
  const rows = market.data.exDividends.filter((e) => e.date >= today && tracked.has(e.symbol));

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="section-title">即將除權息</h2>
          <p className="section-hint">
            你持有或自選的台股。要領這次股利，最晚在除息日前一個交易日買進。
          </p>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 pb-5 pt-2 text-sm text-slate-500 dark:text-zinc-400 sm:px-6">
          目前公告裡沒有這些股票。
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 pb-2 pt-1 dark:divide-zinc-800">
          {rows.map((e) => {
            const held = shares.get(e.symbol);
            return (
              <li
                key={`${e.symbol}-${e.date}`}
                className="flex items-baseline justify-between gap-4 px-4 py-3 text-sm sm:px-6"
              >
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
                  <span className="num font-num text-slate-600 dark:text-zinc-300">{e.date}</span>
                  <Link
                    to={`/stock/${encodeURIComponent(e.symbol)}`}
                    className="font-semibold text-slate-900 hover:text-brand dark:text-zinc-100"
                  >
                    {e.name}
                  </Link>
                  <span className="text-xs text-slate-500 dark:text-zinc-400">
                    {e.symbol}・{KIND[e.kind] ?? e.kind}
                  </span>
                </div>
                <div className="shrink-0 text-right">
                  <p className="num font-num font-semibold text-slate-900 dark:text-zinc-100">
                    {e.cash ? `每股 ${formatNumber(e.cash, 4)} 元` : '金額未公告'}
                  </p>
                  <p className="num font-num text-xs text-slate-500 dark:text-zinc-400">
                    {held
                      ? e.cash
                        ? `${formatShares(held)} 股，約 ${formatTotal(held * e.cash, 'TWD')}`
                        : `持有 ${formatShares(held)} 股`
                      : '自選股'}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500 dark:border-zinc-800 dark:text-zinc-400 sm:px-6">
        資料來自證交所與櫃買中心，更新至 {market.data.asOf}。
      </p>
    </section>
  );
}
