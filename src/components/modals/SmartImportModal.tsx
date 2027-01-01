import { useRef, useState, type DragEvent } from 'react';
import { Modal } from '@/components/ui/Modal';
import {
  BROKER_LABELS,
  decodeStatement,
  missingFx,
  parseBrokerCSV,
  type ParseResult,
  type ParsedTransactionCandidate,
} from '@/lib/brokerParser';
import { cn } from '@/lib/cn';
import { formatNumber, formatShares } from '@/lib/format';
import { guessCurrency } from '@/lib/fx';
import { TRANSACTION_TYPE_LABEL } from '@/lib/ledger';
import { rateOnOrBefore, type DatedClose } from '@/lib/performance';
import { useToast } from '@/lib/toast';
import { loadTwMarket } from '@/lib/twMarket';
import { fetchHistory } from '@/services/stocks';
import { useStockStore } from '@/store/useStockStore';

const MAX_BYTES = 10 * 1024 * 1024;

export function SmartImportModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  return isOpen ? <ImportDialog onClose={onClose} /> : null;
}

/** 依成交日補上匯率；抓不到就留空，之後可以在單筆紀錄裡補 */
async function withFxRates(items: ParsedTransactionCandidate[]) {
  const histories = new Map<string, DatedClose[]>(
    await Promise.all(
      [...missingFx(items)].map(async ([currency, from]) => {
        const h = await fetchHistory(`${currency}TWD=X`, from).catch(() => null);
        return [currency, h?.closes ?? []] as const;
      }),
    ),
  );
  return items.map((c) => ({
    ...c,
    fxRate: c.fxRate ?? rateOnOrBefore(histories.get(guessCurrency(c.symbol)) ?? [], c.tradedAt),
  }));
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const transactions = useStockStore((s) => s.transactions);
  const addTransactionsBatch = useStockStore((s) => s.addTransactionsBatch);
  const isDemo = useStockStore((s) => s.isDemo);
  const clearDemoData = useStockStore((s) => s.clearDemoData);
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);

  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<ParseResult | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [clearDemo, setClearDemo] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);

  async function read(file: File) {
    setError(null);
    setProblems([]);
    if (/\.(xlsx?|pdf|ods)$/i.test(file.name)) {
      setError('目前只讀 CSV。請用 Excel 開啟後另存成 CSV，或在券商網站選擇下載 CSV。');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('檔案超過 10 MB，請分年度匯出再匯入。');
      return;
    }
    const [buffer, market] = await Promise.all([file.arrayBuffer(), loadTwMarket()]);
    const parsed = parseBrokerCSV(decodeStatement(buffer), transactions, market);
    if (parsed.totalRows === 0) {
      setError('找不到交易資料。檔案需要有代號、股數和價格的標題列。');
      return;
    }
    setFileName(file.name);
    setResult(parsed);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) void read(file);
  }

  const selected =
    result?.candidates.filter((c) => c.isValid && !(skipDuplicates && c.isDuplicate)) ?? [];

  async function confirm() {
    setBusy(true);
    try {
      const items = await withFxRates(selected);
      if (isDemo && clearDemo) clearDemoData();
      const res = await addTransactionsBatch(
        items.map(({ symbol, type, shares, price, fee, tax, fxRate, account, tradedAt, note }) => ({
          symbol,
          type,
          shares,
          price,
          fee,
          tax,
          fxRate,
          account,
          tradedAt,
          note,
        })),
      );
      if (res.importedCount > 0) toast.success(`已匯入 ${res.importedCount} 筆`);
      if (res.errors.length === 0) onClose();
      else {
        setProblems(res.errors);
        setResult(null);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="匯入對帳單"
      hint={result ? `${fileName}，${result.brokerName}` : '讀取券商下載的 CSV，確認後才會寫進帳本'}
      onClose={onClose}
      className={result ? 'max-w-4xl' : undefined}
      footer={
        result ? (
          <>
            <button type="button" onClick={() => setResult(null)} className="btn mr-auto">
              換一個檔案
            </button>
            <button type="button" onClick={onClose} className="btn">
              取消
            </button>
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={busy || selected.length === 0}
              className="btn btn-primary"
            >
              {busy ? '匯入中…' : `匯入 ${selected.length} 筆`}
            </button>
          </>
        ) : undefined
      }
    >
      {problems.length > 0 && (
        <div role="alert" className="mb-4 text-sm">
          <p className="font-semibold text-slate-900 dark:text-zinc-100">
            有 {problems.length} 筆沒有匯入，其餘已寫進帳本
          </p>
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-slate-600 dark:text-zinc-400">
            {problems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p role="alert" className="mb-4 text-sm font-medium text-down">
          {error}
        </p>
      )}

      {!result ? (
        <>
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              'w-full rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors',
              dragging
                ? 'border-brand bg-brand-soft dark:bg-brand/15'
                : 'border-slate-300 hover:border-brand dark:border-zinc-700',
            )}
          >
            <span className="block font-semibold text-slate-900 dark:text-zinc-100">
              選擇檔案，或拖曳到這裡
            </span>
            <span className="mt-1 block text-sm text-slate-500 dark:text-zinc-400">
              CSV 或 TXT，UTF-8 與 Big5 都可以
            </span>
          </button>
          <input
            ref={input}
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void read(file);
            }}
          />
          <p className="mt-4 text-sm text-slate-500 dark:text-zinc-400">
            會自動辨識{' '}
            {Object.entries(BROKER_LABELS)
              .filter(([k]) => k !== 'GENERIC')
              .map(([, label]) => label)
              .join('、')}
            ；其他券商只要有代號、股數和價格欄位也能讀。
          </p>
        </>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            讀到 {result.totalRows} 筆
            {result.duplicateCount > 0 && `，${result.duplicateCount} 筆帳本裡已經有`}
            {result.errorCount > 0 && `，${result.errorCount} 筆有問題不會匯入`}
            {result.ignoredCount > 0 && `，另外略過 ${result.ignoredCount} 列和持股無關的資料`}
            。
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700 dark:text-zinc-300">
            {result.duplicateCount > 0 && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                略過已經有的紀錄
              </label>
            )}
            {isDemo && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={clearDemo}
                  onChange={(e) => setClearDemo(e.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                匯入前清空示範資料
              </label>
            )}
          </div>
          <div className="-mx-4 overflow-x-auto sm:-mx-6">
            <table className="table">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>標的</th>
                  <th>類型</th>
                  <th className="text-right">股數</th>
                  <th className="text-right">單價</th>
                  <th className="text-right">手續費</th>
                  <th className="text-right">稅</th>
                  <th>狀態</th>
                </tr>
              </thead>
              <tbody>
                {result.candidates.slice(0, 300).map((c) => {
                  const skipped = !c.isValid || (skipDuplicates && c.isDuplicate);
                  return (
                    <tr key={c.tempId} className={cn(skipped && 'opacity-60')}>
                      <td className="num whitespace-nowrap font-num">{c.tradedAt || '—'}</td>
                      <td className="font-semibold">{c.symbol || '—'}</td>
                      <td className="whitespace-nowrap">{TRANSACTION_TYPE_LABEL[c.type] ?? c.type}</td>
                      <td className="num text-right font-num">{formatShares(c.shares)}</td>
                      <td className="num text-right font-num">{formatNumber(c.price, 4)}</td>
                      <td className="num text-right font-num">{formatNumber(c.fee)}</td>
                      <td className="num text-right font-num">{formatNumber(c.tax ?? 0)}</td>
                      <td className={cn('whitespace-nowrap', !c.isValid && 'text-down')}>
                        {c.validationError ?? (c.isDuplicate ? '已經有了' : '可匯入')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {result.candidates.length > 300 && (
            <p className="text-sm text-slate-500 dark:text-zinc-400">
              只預覽前 300 筆，匯入時會處理全部 {result.candidates.length} 筆。
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
