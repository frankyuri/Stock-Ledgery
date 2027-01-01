import { useCurrency, type CurrencyType } from '@/lib/hooks/useCurrency';
import { useToast } from '@/lib/toast';
import { cn } from '@/lib/cn';
import { DollarSign } from 'lucide-react';

interface CurrencyToggleProps {
  className?: string;
  variant?: 'pill' | 'button';
}

export function CurrencyToggle({ className, variant = 'pill' }: CurrencyToggleProps) {
  const { baseCurrency, setBaseCurrency, fxRate } = useCurrency();
  const toast = useToast();

  const handleSelect = (c: CurrencyType) => {
    if (c === baseCurrency) return;
    setBaseCurrency(c);
    toast.info(
      `已切換金額顯示為：${c === 'TWD' ? '新台幣 (NT$)' : '美元 ($)'} · 參考匯率 1 USD ≈ ${fxRate} TWD`,
    );
  };

  if (variant === 'button') {
    return (
      <button
        type="button"
        onClick={() => handleSelect(baseCurrency === 'TWD' ? 'USD' : 'TWD')}
        className={cn(
          'btn',
          className,
        )}
        title={`點擊切換顯示幣別（目前：${baseCurrency}）`}
        aria-label="切換顯示幣別"
      >
        <DollarSign className="h-3.5 w-3.5 text-brand" />
        <span className="font-num font-bold">
          {baseCurrency === 'TWD' ? 'NT$ 台幣' : '$ 美元'}
        </span>
      </button>
    );
  }

  return (
    <div
      className={cn(
        'segment touch-action-manipulation',
        className,
      )}
      title={`全域顯示幣別切換（目前：${baseCurrency}，1 USD ≈ ${fxRate} TWD）`}
    >
      <button
        type="button"
        onClick={() => handleSelect('TWD')}
        className={cn(
          'whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold transition-colors touch-action-manipulation',
          baseCurrency === 'TWD'
            ? 'bg-white text-slate-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50'
            : 'text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200',
        )}
      >
        NT$<span className="hidden sm:inline"> 台幣</span>
      </button>
      <button
        type="button"
        onClick={() => handleSelect('USD')}
        className={cn(
          'whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold transition-colors',
          baseCurrency === 'USD'
            ? 'bg-white text-slate-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50'
            : 'text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200',
        )}
      >
        $<span className="hidden sm:inline"> 美元</span>
      </button>
    </div>
  );
}
