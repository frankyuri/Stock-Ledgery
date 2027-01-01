import { useMemo, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { LineAreaChart } from '@/components/charts/LineAreaChart';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { ValuationNotice } from '@/components/ui/ValuationNotice';
import { cn } from '@/lib/cn';
import { todayISO } from '@/lib/date';
import { changeColor, formatNumber, formatPercent, formatTotal } from '@/lib/format';
import { useCurrency } from '@/lib/hooks/useCurrency';
import { latestByCurrency, netWorthSeries } from '@/lib/netWorth';
import { portfolioQueryOptions } from '@/lib/queries/portfolio';
import { useToast } from '@/lib/toast';
import { useStockStore } from '@/store/useStockStore';

const CURRENCIES = ['TWD', 'USD', 'HKD', 'JPY', 'EUR', 'GBP', 'CNY'];
const PAGE = 20;

interface Row {
  id: string;
  currency: string;
  cash: string;
  securities: string;
  other: string;
}

function newRow(currency = 'TWD'): Row {
  return { id: `${Date.now()}-${Math.random()}`, currency, cash: '', securities: '', other: '' };
}

export function Assets() {
  const toast = useToast();
  const { baseCurrency, fxRates } = useCurrency();
  const assets = useStockStore((s) => s.assets);
  const autoSnapshot = useStockStore((s) => s.autoSnapshot);
  const setAutoSnapshot = useStockStore((s) => s.setAutoSnapshot);
  const removeAssetSnapshot = useStockStore((s) => s.removeAssetSnapshot);
  const [limit, setLimit] = useState(PAGE);

  const { points, missingCurrencies } = useMemo(
    () => netWorthSeries(assets, baseCurrency, fxRates),
    [assets, baseCurrency, fxRates],
  );
  const chartData = useMemo(
    () => points.map((p) => ({ time: p.time, value: p.value })),
    [points],
  );
  const sorted = useMemo(
    () =>
      [...assets].sort(
        (a, b) => b.date.localeCompare(a.date) || a.currency.localeCompare(b.currency),
      ),
    [assets],
  );

  const first = points[0];
  const latest = points[points.length - 1];
  const change = latest && first ? latest.value - first.value : 0;

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader title="淨值" hint="現金、證券與其他資產加起來，隨時間怎麼變化。">
        <CurrencyToggle className="md:hidden" />
        <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600 dark:text-zinc-300">
          <input
            type="checkbox"
            className="h-4 w-4 accent-brand"
            checked={autoSnapshot}
            onChange={(e) => setAutoSnapshot(e.target.checked)}
          />
          每天自動記錄一次
        </label>
      </PageHeader>

      {latest ? (
        <>
          <ValuationNotice failedSymbols={[]} missingCurrencies={missingCurrencies} />
          <section className="card">
            <div className="grid grid-cols-1 gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
              <div>
                <h2 className="text-sm text-slate-500 dark:text-zinc-400">
                  {latest.time} 的淨值
                </h2>
                <p className="num mt-1 font-num text-3xl font-semibold text-slate-900 dark:text-zinc-100">
                  {formatTotal(latest.value, baseCurrency)}
                </p>
                {points.length > 1 && (
                  <p className={cn('num mt-2 font-num text-sm font-semibold', changeColor(change))}>
                    {formatTotal(change, baseCurrency, true)}
                    {first.value > 0 && `（${formatPercent((change / first.value) * 100)}）`}
                    <span className="ml-1.5 inline-block font-normal text-slate-500 dark:text-zinc-400">
                      從 {first.time} 起
                    </span>
                  </p>
                )}
                <dl className="mt-6 divide-y divide-slate-100 text-sm dark:divide-zinc-800">
                  {(
                    [
                      ['現金', latest.cash],
                      ['證券', latest.securities],
                      ['其他', latest.other],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
                      <dt className="text-slate-500 dark:text-zinc-400">{label}</dt>
                      <dd className="num font-num font-semibold text-slate-900 dark:text-zinc-100">
                        {formatTotal(value, baseCurrency)}
                        <span className="ml-2 inline-block w-12 text-right text-xs font-normal text-slate-500 dark:text-zinc-400">
                          {latest.value > 0 ? `${((value / latest.value) * 100).toFixed(1)}%` : '—'}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
              {points.length > 1 ? (
                <LineAreaChart data={chartData} height={280} />
              ) : (
                <p className="flex items-center justify-center rounded-xl bg-slate-50 p-8 text-center text-sm text-slate-500 dark:bg-white/[0.03] dark:text-zinc-400">
                  再記錄一次，就會開始畫出走勢。
                </p>
              )}
            </div>
          </section>
        </>
      ) : (
        <EmptyState title="還沒有淨值紀錄">
          在下方填入今天的現金與證券金額。有持股的話，之後每天第一次開啟時會自動補上一筆。
        </EmptyState>
      )}

      <SnapshotForm />

      {sorted.length > 0 && (
        <section className="card overflow-hidden">
          <div className="card-header pb-3">
            <div>
              <h2 className="section-title">紀錄</h2>
              <p className="section-hint">金額為原幣，共 {sorted.length} 筆</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>幣別</th>
                  <th className="text-right">現金</th>
                  <th className="text-right">證券</th>
                  <th className="text-right">其他</th>
                  <th className="text-right">合計</th>
                  <th>備註</th>
                  <th>
                    <span className="sr-only">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, limit).map((a) => (
                  <tr key={a.id}>
                    <td className="num">{a.date}</td>
                    <td className="font-semibold text-slate-900 dark:text-zinc-100">{a.currency}</td>
                    <td className="num text-right">{formatNumber(a.cash)}</td>
                    <td className="num text-right">{formatNumber(a.securities)}</td>
                    <td className="num text-right">{formatNumber(a.other)}</td>
                    <td className="num text-right font-semibold text-slate-900 dark:text-zinc-100">
                      {formatNumber(a.cash + a.securities + a.other)}
                    </td>
                    <td className="max-w-[16rem] truncate text-slate-500 dark:text-zinc-400">
                      {a.note}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await removeAssetSnapshot(a.id);
                          toast.info('已刪除這筆紀錄');
                        }}
                        className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-down dark:hover:bg-white/10"
                        aria-label={`刪除 ${a.date} ${a.currency} 紀錄`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sorted.length > limit && (
            <div className="border-t border-slate-100 p-3 text-center dark:border-zinc-800">
              <button type="button" className="btn" onClick={() => setLimit((n) => n + PAGE * 2)}>
                顯示更早的紀錄
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function SnapshotForm() {
  const toast = useToast();
  const assets = useStockStore((s) => s.assets);
  const holdings = useStockStore((s) => s.holdings);
  const addAssetSnapshot = useStockStore((s) => s.addAssetSnapshot);
  const { data: portfolio } = useQuery(portfolioQueryOptions(holdings));

  const [date, setDate] = useState(todayISO());
  const [rows, setRows] = useState<Row[]>(() => [newRow()]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const latest = useMemo(() => latestByCurrency(assets), [assets]);
  const securities = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of portfolio?.holdings ?? []) {
      m.set(p.currency, (m.get(p.currency) ?? 0) + p.marketValue);
    }
    return m;
  }, [portfolio]);

  function updateRow(id: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  /** 證券帶入目前市值，現金與其他帶入上次紀錄 */
  function prefill() {
    const currencies = [...new Set([...securities.keys(), ...latest.keys()])];
    if (currencies.length === 0) return;
    setRows(
      currencies.map((currency) => {
        const prev = latest.get(currency);
        const value = securities.get(currency) ?? prev?.securities ?? 0;
        return {
          ...newRow(currency),
          cash: String(prev?.cash ?? 0),
          securities: String(Math.round(value * 100) / 100),
          other: String(prev?.other ?? 0),
        };
      }),
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const used = new Set<string>();
    const parsed: { currency: string; cash: number; securities: number; other: number }[] = [];
    for (const r of rows) {
      if (used.has(r.currency)) return setError(`${r.currency} 填了兩次，請合併成一列`);
      used.add(r.currency);
      const values = [r.cash, r.securities, r.other].map((v) =>
        Number(v.replace(/,/g, '').trim() || 0),
      );
      if (values.some((v) => !Number.isFinite(v))) return setError(`${r.currency} 的金額要填數字`);
      if (values[1] < 0) return setError(`${r.currency} 的證券市值不能是負數`);
      const [cash, sec, other] = values;
      const blank = !r.cash.trim() && !r.securities.trim() && !r.other.trim();
      // 全部歸零也要能記錄，否則某個幣別清空後會一直沿用舊金額
      if (blank || (cash + sec + other === 0 && !latest.has(r.currency))) continue;
      parsed.push({ currency: r.currency, cash, securities: sec, other });
    }
    if (parsed.length === 0) return setError('至少填一個幣別的金額');
    for (const p of parsed) await addAssetSnapshot({ date, note, ...p });
    toast.success('已記錄淨值');
    setRows([newRow()]);
    setNote('');
  }

  return (
    <form onSubmit={onSubmit} className="card">
      <div className="card-header">
        <div>
          <h2 className="section-title">記錄一筆</h2>
          <p className="section-hint">同一天同幣別只保留最新的一筆；負債可在「其他」填負數</p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={prefill}
          disabled={securities.size + latest.size === 0}
        >
          帶入目前持股與上次金額
        </button>
      </div>
      <div className="card-body space-y-3">
        {rows.map((r) => (
          <div
            key={r.id}
            className="grid grid-cols-2 gap-3 sm:grid-cols-[6.5rem_repeat(3,minmax(0,1fr))_auto] sm:items-end"
          >
            <Field label="幣別">
              <select
                value={r.currency}
                onChange={(e) => updateRow(r.id, { currency: e.target.value })}
                className="input"
              >
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            {(
              [
                ['cash', '現金'],
                ['securities', '證券'],
                ['other', '其他'],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={label}>
                <input
                  value={r[key]}
                  onChange={(e) => updateRow(r.id, { [key]: e.target.value })}
                  inputMode="decimal"
                  placeholder="0"
                  className="input num font-num"
                />
              </Field>
            ))}
            <button
              type="button"
              onClick={() => setRows((prev) => prev.filter((x) => x.id !== r.id))}
              className={cn('btn-icon', rows.length === 1 && 'hidden')}
              aria-label={`移除 ${r.currency} 這一列`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
          <Field label="日期">
            <input
              type="date"
              value={date}
              max={todayISO()}
              onChange={(e) => setDate(e.target.value)}
              className="input num font-num"
              required
            />
          </Field>
          <Field label="備註">
            <input
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              className="input"
            />
          </Field>
        </div>
        {error && (
          <p role="alert" className="text-sm font-semibold text-down">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-between gap-2 pt-1">
          <button
            type="button"
            className="btn"
            disabled={rows.length >= CURRENCIES.length}
            onClick={() =>
              setRows((prev) => [
                ...prev,
                newRow(CURRENCIES.find((c) => !prev.some((r) => r.currency === c))),
              ])
            }
          >
            <Plus className="h-4 w-4" />
            加一個幣別
          </button>
          <button type="submit" className="btn btn-primary">
            儲存
          </button>
        </div>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs text-slate-500 dark:text-zinc-400">{label}</span>
      {children}
    </label>
  );
}
