import { useMemo, useState } from 'react';
import { Download, FileUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { LedgerHints } from '@/components/portfolio/LedgerHints';
import { QuickTradeModal } from '@/components/modals/QuickTradeModal';
import { SmartImportModal } from '@/components/modals/SmartImportModal';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';
import { EmptyState } from '@/components/ui/EmptyState';
import { MetricStrip } from '@/components/ui/MetricStrip';
import { PageHeader } from '@/components/ui/PageHeader';
import { cn } from '@/lib/cn';
import { downloadText, transactionsToCsv } from '@/lib/csv';
import { todayISO } from '@/lib/date';
import { changeColor, formatCurrency, formatNumber, formatTotal } from '@/lib/format';
import { guessCurrency } from '@/lib/fx';
import { useTwMarket } from '@/lib/hooks/useTwMarket';
import { TRANSACTION_TYPE_LABEL } from '@/lib/ledger';
import { ledgerTotals } from '@/lib/ledgerTotals';
import { useToast } from '@/lib/toast';
import { cashFlow, quantityText } from '@/lib/transactionView';
import { useStockStore } from '@/store/useStockStore';
import type { Transaction, TransactionType } from '@/types/stock';

const PAGE_SIZE = 100;

export function Transactions() {
  const transactions = useStockStore((s) => s.transactions);
  const removeTransaction = useStockStore((s) => s.removeTransaction);
  const base = useStockStore((s) => s.baseCurrency);
  const fxRates = useStockStore((s) => s.fxRates);
  const market = useTwMarket();
  const toast = useToast();

  const [type, setType] = useState<'ALL' | TransactionType>('ALL');
  const [year, setYear] = useState('ALL');
  const [account, setAccount] = useState('ALL');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [dialog, setDialog] = useState<{ edit: Transaction | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const totals = useMemo(
    () => ledgerTotals(transactions, base, fxRates),
    [transactions, base, fxRates],
  );
  const sells = useMemo(
    () => transactions.filter((t) => t.type === 'SELL' && t.realizedGainLoss != null),
    [transactions],
  );
  const wins = sells.filter((t) => (t.realizedGainLoss ?? 0) > 0).length;
  const years = useMemo(
    () => [...new Set(transactions.map((t) => t.tradedAt.slice(0, 4)))].sort().reverse(),
    [transactions],
  );
  const accounts = useMemo(
    () => [...new Set(transactions.map((t) => t.account).filter(Boolean))].sort() as string[],
    [transactions],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return transactions.filter(
      (t) =>
        (type === 'ALL' || t.type === type) &&
        (year === 'ALL' || t.tradedAt.startsWith(year)) &&
        (account === 'ALL' || t.account === account) &&
        (!q ||
          t.symbol.includes(q) ||
          (market?.nameOf(t.symbol) ?? '').toUpperCase().includes(q) ||
          (t.note ?? '').toUpperCase().includes(q)),
    );
  }, [transactions, type, year, account, query, market]);

  function exportCsv() {
    downloadText(
      `stocktify-${todayISO()}.csv`,
      transactionsToCsv(filtered),
      'text/csv;charset=utf-8',
    );
    toast.success(`已匯出 ${filtered.length} 筆`);
  }

  async function remove(t: Transaction) {
    setConfirmId(null);
    const res = await removeTransaction(t.id);
    if (!res.ok) toast.error(res.error);
    else if (res.warning) toast.warning(res.warning);
    else toast.success(`已刪除 ${t.tradedAt} ${TRANSACTION_TYPE_LABEL[t.type]} ${t.symbol}`);
  }

  const rowProps = (t: Transaction) => ({
    t,
    name: market?.nameOf(t.symbol),
    confirming: confirmId === t.id,
    onEdit: () => setDialog({ edit: t }),
    onAskRemove: () => setConfirmId(t.id),
    onCancelRemove: () => setConfirmId(null),
    onRemove: () => void remove(t),
  });
  const visible = filtered.slice(0, limit);

  return (
    <div className="space-y-6">
      <PageHeader title="交易紀錄" hint="買賣、股利、配股與分割都記在這裡，持股和均價由這份紀錄算出。">
        <CurrencyToggle className="md:hidden" />
        <button type="button" onClick={() => setImporting(true)} className="btn">
          <FileUp className="h-4 w-4" aria-hidden />
          匯入對帳單
        </button>
        {filtered.length > 0 && (
          <button type="button" onClick={exportCsv} className="btn">
            <Download className="h-4 w-4" aria-hidden />
            匯出
          </button>
        )}
        <button type="button" onClick={() => setDialog({ edit: null })} className="btn btn-primary">
          <Plus className="h-4 w-4" aria-hidden />
          記一筆
        </button>
      </PageHeader>

      {transactions.length === 0 ? (
        <EmptyState title="還沒有任何紀錄">
          記下第一筆買進，或把券商的對帳單匯進來。
        </EmptyState>
      ) : (
        <>
          <LedgerHints />

          <MetricStrip
            items={[
              {
                label: '淨投入',
                value: formatTotal(totals.netInvested, base),
                hint: '買進減去賣出收回的金額',
              },
              {
                label: '已實現損益',
                value: formatTotal(totals.realized, base, true),
                tone: changeColor(totals.realized),
                hint:
                  sells.length > 0
                    ? `${sells.length} 筆賣出，${Math.round((wins / sells.length) * 100)}% 獲利`
                    : '還沒有賣出',
              },
              {
                label: '已領股利',
                value: formatTotal(totals.dividends, base),
                hint: '扣稅後實際入帳',
              },
              {
                label: '手續費與稅',
                value: formatTotal(totals.fees + totals.taxes, base),
                hint: `手續費 ${formatTotal(totals.fees, base)}，稅 ${formatTotal(totals.taxes, base)}`,
              },
            ]}
          />

          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200/80 p-3 dark:border-zinc-800 sm:px-6 sm:py-4">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="搜尋代號、名稱或備註"
                placeholder="搜尋代號、名稱或備註"
                className="input w-full sm:w-64"
              />
              <Filter
                label="類型"
                value={type}
                onChange={(v) => setType(v as 'ALL' | TransactionType)}
                options={Object.entries(TRANSACTION_TYPE_LABEL)}
              />
              <Filter
                label="年度"
                value={year}
                onChange={setYear}
                options={years.map((y) => [y, `${y} 年`])}
              />
              {accounts.length > 0 && (
                <Filter
                  label="帳戶"
                  value={account}
                  onChange={setAccount}
                  options={accounts.map((a) => [a, a])}
                />
              )}
              <p className="num ml-auto text-sm text-slate-500 dark:text-zinc-400">
                {filtered.length} 筆
              </p>
            </div>

            {filtered.length === 0 ? (
              <p className="px-6 py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
                沒有符合條件的紀錄。
              </p>
            ) : (
              <>
                <ul className="divide-y divide-slate-100 dark:divide-zinc-800 md:hidden">
                  {visible.map((t) => (
                    <MobileRow key={t.id} {...rowProps(t)} />
                  ))}
                </ul>
                <div className="hidden overflow-x-auto md:block">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>日期</th>
                        <th>標的</th>
                        <th>類型</th>
                        <th className="text-right">數量與單價</th>
                        <th className="text-right">收付金額</th>
                        <th className="text-right">損益</th>
                        <th aria-label="操作" />
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((t) => (
                        <DesktopRow key={t.id} {...rowProps(t)} />
                      ))}
                    </tbody>
                  </table>
                </div>
                {filtered.length > limit && (
                  <div className="border-t border-slate-200/80 p-3 text-center dark:border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setLimit((n) => n + PAGE_SIZE)}
                      className="btn"
                    >
                      再顯示 {Math.min(PAGE_SIZE, filtered.length - limit)} 筆
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}

      <QuickTradeModal
        key={dialog?.edit?.id ?? 'new'}
        isOpen={dialog !== null}
        onClose={() => setDialog(null)}
        editTransaction={dialog?.edit}
      />
      <SmartImportModal isOpen={importing} onClose={() => setImporting(false)} />
    </div>
  );
}

function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="input w-auto"
    >
      <option value="ALL">所有{label}</option>
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
}

interface RowProps {
  t: Transaction;
  name?: string;
  confirming: boolean;
  onEdit: () => void;
  onAskRemove: () => void;
  onCancelRemove: () => void;
  onRemove: () => void;
}

function Actions({ t, confirming, onEdit, onAskRemove, onCancelRemove, onRemove }: RowProps) {
  if (confirming) {
    return (
      <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
        <button type="button" onClick={onCancelRemove} className="btn">
          保留
        </button>
        <button type="button" onClick={onRemove} className="btn font-semibold text-down" autoFocus>
          刪除
        </button>
      </div>
    );
  }
  const label = `${t.tradedAt} ${TRANSACTION_TYPE_LABEL[t.type]} ${t.symbol}`;
  return (
    <div className="flex items-center justify-end">
      <button type="button" onClick={onEdit} className="btn-icon" aria-label={`修改 ${label}`}>
        <Pencil className="h-4 w-4" />
      </button>
      <button type="button" onClick={onAskRemove} className="btn-icon" aria-label={`刪除 ${label}`}>
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}

function SyncNote({ t }: { t: Transaction }) {
  if (t.syncState === 'failed') {
    return <span className="block text-xs text-down">沒有上傳：{t.syncError}</span>;
  }
  if (t.syncState === 'pending') {
    return <span className="block text-xs text-slate-500 dark:text-zinc-400">等待上傳</span>;
  }
  return null;
}

function DesktopRow(props: RowProps) {
  const { t, name } = props;
  const currency = guessCurrency(t.symbol);
  const flow = cashFlow(t);
  const cost = t.fee + (t.tax ?? 0);
  return (
    <tr>
      <td className="num whitespace-nowrap font-num">{t.tradedAt}</td>
      <td>
        <span className="font-semibold text-slate-900 dark:text-zinc-100">{t.symbol}</span>
        {name && <span className="block text-xs text-slate-500 dark:text-zinc-400">{name}</span>}
      </td>
      <td className="w-full max-w-0">
        {TRANSACTION_TYPE_LABEL[t.type]}
        {(t.account || t.note) && (
          <span className="block truncate text-xs text-slate-500 dark:text-zinc-400" title={t.note}>
            {[t.account, t.note].filter(Boolean).join('・')}
          </span>
        )}
        <SyncNote t={t} />
      </td>
      <td className="num whitespace-nowrap text-right font-num">
        {quantityText(t)}
        {flow != null && (
          <span className="block text-xs text-slate-500 dark:text-zinc-400">
            {t.type === 'DIVIDEND' ? '每股' : '單價'} {formatNumber(t.price, t.type === 'DIVIDEND' ? 4 : 2)}
          </span>
        )}
      </td>
      <td className="num whitespace-nowrap text-right font-num">
        <span className="font-semibold text-slate-900 dark:text-zinc-100">
          {flow == null ? '—' : formatCurrency(flow, currency, { signed: true })}
        </span>
        {flow != null && cost > 0 && (
          <span className="block text-xs text-slate-500 dark:text-zinc-400">
            含費用與稅 {formatNumber(cost)}
          </span>
        )}
      </td>
      <td className="num whitespace-nowrap text-right font-num font-semibold">
        {t.type === 'SELL' && t.realizedGainLoss != null ? (
          <span className={changeColor(t.realizedGainLoss)}>
            {formatCurrency(t.realizedGainLoss, currency, { signed: true })}
          </span>
        ) : (
          '—'
        )}
      </td>
      <td>
        <Actions {...props} />
      </td>
    </tr>
  );
}

function MobileRow(props: RowProps) {
  const { t, name } = props;
  const currency = guessCurrency(t.symbol);
  const flow = cashFlow(t);
  return (
    <li className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold text-slate-900 dark:text-zinc-100">
            {TRANSACTION_TYPE_LABEL[t.type]} {t.symbol}
            {name && (
              <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-zinc-400">
                {name}
              </span>
            )}
          </p>
          <p className="num mt-0.5 font-num text-xs text-slate-500 dark:text-zinc-400">
            {t.tradedAt}・{quantityText(t)}
            {flow != null && ` × ${formatNumber(t.price, t.type === 'DIVIDEND' ? 4 : 2)}`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          {flow != null && (
            <p className="num font-num text-sm font-semibold text-slate-900 dark:text-zinc-100">
              {formatCurrency(flow, currency, { signed: true })}
            </p>
          )}
          {t.type === 'SELL' && t.realizedGainLoss != null && (
            <p className={cn('num font-num text-xs', changeColor(t.realizedGainLoss))}>
              損益 {formatCurrency(t.realizedGainLoss, currency, { signed: true })}
            </p>
          )}
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between gap-3">
        <div className="min-w-0 text-xs text-slate-500 dark:text-zinc-400">
          <p className="truncate">{[t.account, t.note].filter(Boolean).join('・')}</p>
          <SyncNote t={t} />
        </div>
        <Actions {...props} />
      </div>
    </li>
  );
}
