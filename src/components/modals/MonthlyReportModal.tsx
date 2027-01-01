import { useState } from 'react';
import { Copy, Printer } from 'lucide-react';
import { Meter } from '@/components/ui/Meter';
import { Modal } from '@/components/ui/Modal';
import { Toggle } from '@/components/ui/Toggle';
import { cn } from '@/lib/cn';
import { todayISO } from '@/lib/date';
import { changeColor, formatPercent, formatTotal } from '@/lib/format';
import { useCurrency } from '@/lib/hooks/useCurrency';
import type { PortfolioValuation } from '@/lib/portfolioValue';
import { useToast } from '@/lib/toast';
import type { Transaction } from '@/types/stock';

interface MonthlyReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  valuation: PortfolioValuation;
  transactions: Transaction[];
}

const HIDDEN = '不顯示';

/** 深色模式下列印也用白底黑字 */
function print() {
  const root = document.documentElement;
  if (root.classList.contains('dark')) {
    root.classList.remove('dark');
    window.addEventListener('afterprint', () => root.classList.add('dark'), { once: true });
  }
  window.print();
}

export function MonthlyReportModal({
  isOpen,
  onClose,
  valuation,
  transactions,
}: MonthlyReportModalProps) {
  const toast = useToast();
  const { baseCurrency } = useCurrency();
  const [hideAmounts, setHideAmounts] = useState(false);

  if (!isOpen) return null;

  const today = todayISO();
  const [year, month] = today.split('-').map(Number);
  const title = `${year} 年 ${month} 月投資月報`;
  const money = (v: number, signed = false) =>
    hideAmounts ? HIDDEN : formatTotal(v, baseCurrency, signed);
  const top = valuation.holdings.slice(0, 5);
  const thisMonth = transactions.filter((t) => t.tradedAt.startsWith(today.slice(0, 7)));
  const count = (type: Transaction['type']) => thisMonth.filter((t) => t.type === type).length;
  const activity = `買進 ${count('BUY')} 筆，賣出 ${count('SELL')} 筆，股利 ${count('DIVIDEND')} 筆`;

  async function copy() {
    const lines = [
      `${title}（${today}）`,
      `市值：${money(valuation.totalValue)}`,
      `未實現損益：${money(valuation.totalGain, true)}（${formatPercent(valuation.totalGainPercent)}）`,
      `本月：${activity}`,
      '主要持股：',
      ...top.map((h) => `  ${h.symbol} ${h.name} ${h.weight.toFixed(1)}%`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast.success('月報文字已複製');
    } catch {
      toast.error('瀏覽器不允許複製，請改用列印');
    }
  }

  return (
    <Modal
      title={title}
      hint={`截至 ${today}，以 ${baseCurrency} 計算`}
      onClose={onClose}
      className="print-area"
      footer={
        <>
          <button type="button" onClick={() => void copy()} className="btn">
            <Copy className="h-4 w-4" aria-hidden />
            複製文字
          </button>
          <button type="button" onClick={print} className="btn btn-primary">
            <Printer className="h-4 w-4" aria-hidden />
            列印或存成 PDF
          </button>
        </>
      }
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
        <Figure label="市值" value={money(valuation.totalValue)} />
        <Figure
          label="未實現損益"
          value={money(valuation.totalGain, true)}
          tone={hideAmounts ? undefined : changeColor(valuation.totalGain)}
        />
        <Figure
          label="報酬率"
          value={formatPercent(valuation.totalGainPercent)}
          tone={changeColor(valuation.totalGainPercent)}
        />
        <Figure label="本月紀錄" value={`${thisMonth.length} 筆`} hint={activity} />
      </dl>

      {top.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-semibold text-slate-900 dark:text-zinc-100">
            最大的 {top.length} 檔持股
          </h3>
          <ul className="mt-3 space-y-3">
            {top.map((h) => (
              <li key={h.symbol}>
                <p className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">
                    <span className="font-semibold text-slate-900 dark:text-zinc-100">
                      {h.symbol}
                    </span>
                    <span className="ml-2 text-xs text-slate-500 dark:text-zinc-400">{h.name}</span>
                  </span>
                  <span className="num shrink-0 font-num text-slate-700 dark:text-zinc-300">
                    {h.weight.toFixed(1)}%
                    {!hideAmounts && (
                      <span className="ml-3 text-slate-500 dark:text-zinc-400">
                        {money(h.valueBase)}
                      </span>
                    )}
                  </span>
                </p>
                <Meter percent={h.weight} label={`${h.symbol} 佔比`} />
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="mt-5 border-t border-slate-200/80 dark:border-zinc-800 print:hidden">
        <Toggle
          label="隱藏金額"
          hint="要分享給別人時打開，只留下百分比。"
          checked={hideAmounts}
          onChange={setHideAmounts}
        />
      </div>
    </Modal>
  );
}

function Figure({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="label-caps">{label}</dt>
      <dd
        className={cn(
          'num mt-0.5 font-num text-xl font-bold',
          tone ?? 'text-slate-900 dark:text-zinc-100',
        )}
      >
        {value}
      </dd>
      {hint && <dd className="text-xs text-slate-500 dark:text-zinc-400">{hint}</dd>}
    </div>
  );
}
