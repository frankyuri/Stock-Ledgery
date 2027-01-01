import { useState } from 'react';
import {
  dividendsToTransactions,
  splitToTransaction,
  useLedgerHints,
} from '@/lib/hooks/useLedgerHints';
import { cn } from '@/lib/cn';
import type { MissingDividend, MissingSplit } from '@/lib/corporateActions';
import { guessCurrency } from '@/lib/fx';
import { formatCurrency, formatNumber, formatShares } from '@/lib/format';
import { useToast } from '@/lib/toast';
import { useStockStore } from '@/store/useStockStore';

const DISMISS_KEY = 'stocktify-ignored-dividends';

function loadIgnored(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISS_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

const keyOf = (d: MissingDividend) => `${d.symbol}|${d.date}`;

/** 持有期間發生過、帳本卻沒有紀錄的分割與配息 */
export function LedgerHints() {
  const { splits, dividends } = useLedgerHints();
  const addTransactionsBatch = useStockStore((s) => s.addTransactionsBatch);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [ignored, setIgnored] = useState(loadIgnored);
  // 打開頁面後才查到的，展開時用動畫，免得下方內容突然跳動
  const [late] = useState(splits.length + dividends.length === 0);

  const pending = dividends.filter((d) => !ignored.has(keyOf(d)));
  if (splits.length === 0 && pending.length === 0) return null;

  async function save(build: () => Promise<Parameters<typeof addTransactionsBatch>[0]>) {
    setBusy(true);
    try {
      const result = await addTransactionsBatch(await build());
      if (result.importedCount > 0) toast.success(`已補上 ${result.importedCount} 筆紀錄`);
      if (result.failedCount > 0) toast.error(result.errors[0] ?? '有紀錄沒有補上');
    } catch {
      toast.error('補登失敗，請稍後再試');
    } finally {
      setBusy(false);
    }
  }

  function ignoreAll() {
    const next = new Set([...ignored, ...pending.map(keyOf)]);
    setIgnored(next);
    localStorage.setItem(DISMISS_KEY, JSON.stringify([...next]));
  }

  return (
    <div className={cn('grid', late && 'reveal')}>
      <div className="min-h-0 space-y-3 overflow-hidden">
        {splits.map((s: MissingSplit) => (
          <div
            key={`${s.symbol}-${s.date}`}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-100/70 px-4 py-3 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200"
          >
            <p className="min-w-0 flex-1 basis-64">
              <strong>{s.symbol}</strong> 在 {s.date} {splitText(s.ratio)}，帳本裡的{' '}
              {formatShares(s.sharesBefore)} 股還沒調整，目前的市值與損益不正確。
            </p>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => save(async () => [splitToTransaction(s)])}
            >
              補上分割
            </button>
          </div>
        ))}

        {splits.length === 0 && pending.length > 0 && (
          <section className="card">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <p className="min-w-0 flex-1 basis-64 text-sm text-slate-600 dark:text-zinc-300">
                持有期間有 <strong className="num">{pending.length}</strong>{' '}
                次配息還沒記進帳本，已領股利與報酬率會因此偏低。
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setOpen((v) => !v)}
                  aria-expanded={open}
                >
                  {open ? '收合' : '看明細'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => save(() => dividendsToTransactions(pending))}
                >
                  {busy ? '補登中…' : '全部補上'}
                </button>
              </div>
            </div>
            {open && (
              <div className="border-t border-slate-100 dark:border-zinc-800">
                <div className="max-h-80 overflow-auto">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>除息日</th>
                        <th>標的</th>
                        <th className="text-right">當時持股</th>
                        <th className="text-right">每股</th>
                        <th className="text-right">稅前金額</th>
                        <th>
                          <span className="sr-only">操作</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pending.map((d) => (
                        <tr key={keyOf(d)}>
                          <td className="num">{d.date}</td>
                          <td className="font-bold text-slate-900 dark:text-zinc-100">{d.symbol}</td>
                          <td className="num text-right">{formatShares(d.shares)}</td>
                          <td className="num text-right">{formatNumber(d.amount, 4)}</td>
                          <td className="num text-right">
                            {formatCurrency(d.amount * d.shares, guessCurrency(d.symbol))}
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              className="font-semibold text-brand hover:underline disabled:opacity-50"
                              disabled={busy}
                              onClick={() => save(() => dividendsToTransactions([d]))}
                            >
                              補上
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-slate-500 dark:text-zinc-400 sm:px-6">
                  <p>補登時美股預設扣 30% 預扣稅，台股單次滿 2 萬扣 2.11%，之後可以逐筆修改。</p>
                  <button type="button" className="font-semibold hover:underline" onClick={ignoreAll}>
                    這些不用記
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function splitText(ratio: number): string {
  if (ratio >= 1) return `每 1 股分割成 ${formatNumber(ratio, 4)} 股`;
  return `每 ${formatNumber(1 / ratio, 4)} 股合併成 1 股`;
}
