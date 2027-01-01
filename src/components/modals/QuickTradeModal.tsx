import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Modal } from '@/components/ui/Modal';
import { SymbolSearchInput } from '@/components/ui/SymbolSearchInput';
import { cn } from '@/lib/cn';
import { todayISO } from '@/lib/date';
import { changeColor, formatCurrency, formatNumber, formatShares } from '@/lib/format';
import { guessCurrency, isTaiwanSymbol } from '@/lib/fx';
import { useDebouncedValue } from '@/lib/hooks/useDebouncedValue';
import { useTwMarket } from '@/lib/hooks/useTwMarket';
import {
  TRANSACTION_TYPE_LABEL,
  computeRealizedForSell,
  reconcileHoldings,
  sharesHeldBefore,
  validateTransaction,
} from '@/lib/ledger';
import { estimateTradeCost } from '@/lib/rebalanceAnalytics';
import { withheldDividendTax } from '@/lib/taxAnalytics';
import { useToast } from '@/lib/toast';
import { fetchFxRateOn, fetchQuote } from '@/services/stocks';
import { useAuthStore } from '@/store/useAuthStore';
import { isDemoId } from '@/store/cloudSync';
import { useStockStore } from '@/store/useStockStore';
import type { Transaction, TransactionType } from '@/types/stock';

interface QuickTradeModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSymbol?: string;
  initialType?: TransactionType;
  editTransaction?: Transaction | null;
}

export function QuickTradeModal({ isOpen, ...props }: QuickTradeModalProps) {
  return isOpen ? <TradeDialog {...props} /> : null;
}

const TYPES: TransactionType[] = ['BUY', 'SELL', 'DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT'];

const SHARES_LABEL: Record<TransactionType, string> = {
  BUY: '股數',
  SELL: '股數',
  DIVIDEND: '參加配息的股數',
  STOCK_DIVIDEND: '配到的股數',
  SPLIT: '1 股變成幾股',
};

/** null 代表使用者沒有動過，採用自動估算的值 */
type Draft = string | null;

function TradeDialog({
  onClose,
  initialSymbol = '',
  initialType = 'BUY',
  editTransaction: edit = null,
}: Omit<QuickTradeModalProps, 'isOpen'>) {
  const toast = useToast();
  const allTransactions = useStockStore((s) => s.transactions);
  const addTransaction = useStockStore((s) => s.addTransaction);
  const updateTransaction = useStockStore((s) => s.updateTransaction);
  const isDemo = useStockStore((s) => s.isDemo);
  const fxRates = useStockStore((s) => s.fxRates);
  const feeDiscount = useAuthStore((s) => s.user?.feeDiscount) ?? 0.6;
  const market = useTwMarket();

  const [type, setType] = useState<TransactionType>(edit?.type ?? initialType);
  const [symbolInput, setSymbolInput] = useState(edit?.symbol ?? initialSymbol);
  const [shares, setShares] = useState<Draft>(edit ? String(edit.shares) : null);
  const [price, setPrice] = useState<Draft>(edit ? String(edit.price) : null);
  const [fee, setFee] = useState<Draft>(edit ? String(edit.fee) : null);
  const [tax, setTax] = useState<Draft>(edit ? String(edit.tax ?? 0) : null);
  const [fxRate, setFxRate] = useState<Draft>(edit?.fxRate ? String(edit.fxRate) : null);
  const [tradedAt, setTradedAt] = useState(edit?.tradedAt ?? todayISO());
  const [account, setAccount] = useState(edit?.account ?? allTransactions[0]?.account ?? '');
  const [note, setNote] = useState(edit?.note ?? '');
  const [clearDemo, setClearDemo] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // 只輸入 2330 也能記到正確的市場
  const typed = symbolInput.trim().toUpperCase();
  const symbol = market?.symbolOf(typed) ?? typed;
  const lookup = useDebouncedValue(symbol);

  // 編輯時，先把自己排除再看當時的持股
  const dropDemo = isDemo && clearDemo && !edit;
  const others = useMemo(
    () => allTransactions.filter((t) => t.id !== edit?.id && !(dropDemo && isDemoId(t.id))),
    [allTransactions, edit, dropDemo],
  );
  const holding = useMemo(
    () =>
      reconcileHoldings(others.filter((t) => t.symbol === symbol && t.tradedAt <= tradedAt))[0] ??
      null,
    [others, symbol, tradedAt],
  );
  const accounts = useMemo(
    () => [...new Set(allTransactions.map((t) => t.account).filter(Boolean))] as string[],
    [allTransactions],
  );

  const { data: quote } = useQuery({
    queryKey: ['quote', lookup],
    queryFn: () => fetchQuote(lookup),
    enabled: lookup.length > 0,
    staleTime: 30_000,
    retry: false,
  });
  const live = quote?.symbol === symbol ? quote : undefined;
  const currency = live?.currency ?? guessCurrency(symbol);
  // 還在打中文名稱時不知道是哪個市場，先不猜幣別
  const known = /^[\x21-\x7e]+$/.test(symbol);
  const foreign = known && currency !== 'TWD';

  const { data: marketRate } = useQuery({
    queryKey: ['fx-on', currency, tradedAt],
    queryFn: () => fetchFxRateOn(currency, tradedAt),
    enabled: foreign && symbol.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(tradedAt),
    staleTime: Infinity,
    retry: false,
  });

  const isTrade = type === 'BUY' || type === 'SELL';
  const hasMoney = isTrade || type === 'DIVIDEND';
  const isToday = tradedAt === todayISO();
  // 前面欄位成雙時，備註自己佔一整列，不留空格
  const fieldsBeforeNote = 3 + (hasMoney ? 2 + (type !== 'BUY' ? 1 : 0) + (foreign ? 1 : 0) : 0);

  // 自動帶入的預設值
  const autoShares =
    type === 'DIVIDEND' && symbol ? sharesHeldBefore(others, symbol, tradedAt) || null : null;
  const sharesText = shares ?? (autoShares ? String(autoShares) : '');
  const autoPrice = isTrade && isToday && live ? String(live.price) : '';
  const priceText = price ?? autoPrice;
  const nShares = Number(sharesText) || 0;
  const nPrice = Number(priceText) || 0;
  const gross = nShares * nPrice;
  const auto = isTrade
    ? estimateTradeCost(symbol, type, gross, feeDiscount)
    : { fee: 0, tax: type === 'DIVIDEND' ? withheldDividendTax(symbol, currency, gross) : 0 };
  const feeText = fee ?? String(auto.fee);
  const taxText = tax ?? String(auto.tax);
  const nFee = Number(feeText) || 0;
  const nTax = Number(taxText) || 0;
  const rateText = fxRate ?? (marketRate ? String(Math.round(marketRate * 1e4) / 1e4) : '');

  const draft: Omit<Transaction, 'id' | 'realizedGainLoss'> = {
    symbol,
    type,
    shares: nShares,
    price: hasMoney ? nPrice : 0,
    fee: hasMoney ? nFee : 0,
    tax: hasMoney && nTax > 0 ? nTax : undefined,
    fxRate: hasMoney && foreign && Number(rateText) > 0 ? Number(rateText) : undefined,
    account: account.trim() || undefined,
    tradedAt,
    note: note.trim() || undefined,
  };

  function changeType(next: TransactionType) {
    setType(next);
    setError(null);
    // 欄位意義不同，換類型時清掉手動輸入的金額
    setShares(null);
    setPrice(null);
    setFee(null);
    setTax(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const check = validateTransaction(draft);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const res = edit
        ? await updateTransaction(edit.id, draft)
        : await addTransaction(draft, { clearDemoFirst: isDemo && clearDemo });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.warning) toast.warning(res.warning);
      else if (type === 'SELL' && res.realizedGainLoss != null) {
        toast.success(
          `已記錄賣出 ${symbol}，損益 ${formatCurrency(res.realizedGainLoss, currency, { signed: true })}`,
        );
      } else {
        toast.success(`已${edit ? '更新' : '記錄'}${TRANSACTION_TYPE_LABEL[type]} ${symbol}`);
      }
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const formId = useId();
  const name = market?.nameOf(symbol) ?? live?.name;

  return (
    <Modal
      title={edit ? '修改紀錄' : '記一筆'}
      hint={name ? `${name}，以 ${currency} 計價` : undefined}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            取消
          </button>
          <button type="submit" form={formId} disabled={saving} className="btn btn-primary">
            {saving ? '儲存中…' : edit ? '儲存修改' : `記錄${TRANSACTION_TYPE_LABEL[type]}`}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4" noValidate>
        {isDemo && !edit && (
          <label className="flex items-start gap-2.5 rounded-xl bg-brand-soft px-3.5 py-3 text-sm text-slate-800 dark:bg-brand/15 dark:text-zinc-200">
            <input
              type="checkbox"
              checked={clearDemo}
              onChange={(e) => setClearDemo(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-brand"
            />
            清空示範資料，從這一筆開始記自己的帳
          </label>
        )}

        <div className="segment flex w-full overflow-x-auto" role="group" aria-label="紀錄類型">
          {TYPES.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => changeType(t)}
              className={cn('segment-item flex-1', type === t && 'segment-item-on')}
            >
              {TRANSACTION_TYPE_LABEL[t]}
            </button>
          ))}
        </div>

        <Field label="標的">
          <SymbolSearchInput
            value={symbolInput}
            onChange={setSymbolInput}
            placeholder="代號或名稱，例如 2330、台積電、AAPL"
          />
        </Field>

        {type !== 'BUY' && symbol && (
          <p className="-mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-zinc-400">
            {holding
              ? `${isToday ? '目前' : `${tradedAt} 時`}持有 ${formatShares(holding.shares)} 股，均價 ${formatNumber(holding.avgCost)}`
              : '這一天沒有持股'}
            {type === 'SELL' && holding && (
              <span className="flex gap-1.5">
                <QuickFill onClick={() => setShares(String(holding.shares / 2))}>一半</QuickFill>
                <QuickFill onClick={() => setShares(String(holding.shares))}>全部</QuickFill>
              </span>
            )}
          </p>
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Field label="日期">
            <input
              type="date"
              max={todayISO()}
              value={tradedAt}
              onChange={(e) => setTradedAt(e.target.value)}
              className="input font-num"
            />
          </Field>
          <Field
            label={SHARES_LABEL[type]}
            hint={type === 'SPLIT' ? '1 拆 4 填 4，10 併 1 填 0.1' : undefined}
          >
            <NumberInput value={sharesText} onChange={setShares} />
          </Field>

          {hasMoney && (
            <>
              <Field
                label={`${type === 'DIVIDEND' ? '每股股利' : '成交價'}${known ? `（${currency}）` : ''}`}
                hint={type === 'DIVIDEND' ? '填扣稅前的金額' : undefined}
                action={
                  isTrade && live && priceText !== String(live.price) ? (
                    <QuickFill onClick={() => setPrice(String(live.price))}>
                      現價 {formatNumber(live.price)}
                    </QuickFill>
                  ) : undefined
                }
              >
                <NumberInput value={priceText} onChange={setPrice} />
              </Field>
              <Field label={type === 'DIVIDEND' ? '匯費等費用' : '手續費'}>
                <NumberInput value={feeText} onChange={(v) => setFee(v)} />
              </Field>
              {type !== 'BUY' && (
                <Field label={type === 'DIVIDEND' ? '預扣稅與補充保費' : '證交稅'}>
                  <NumberInput value={taxText} onChange={(v) => setTax(v)} />
                </Field>
              )}
              {foreign && (
                <Field label={`當天匯率（1 ${currency} 換台幣）`}>
                  <NumberInput
                    value={rateText}
                    onChange={setFxRate}
                    placeholder={String(fxRates[currency] ?? '')}
                  />
                </Field>
              )}
            </>
          )}
          <Field label="帳戶（選填）">
            <input
              list={`${formId}-accounts`}
              value={account}
              maxLength={40}
              onChange={(e) => setAccount(e.target.value)}
              placeholder="例如 永豐、Firstrade"
              className="input"
            />
            <datalist id={`${formId}-accounts`}>
              {accounts.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </Field>
          <Field label="備註（選填）" className={cn(fieldsBeforeNote % 2 === 0 && 'col-span-2')}>
            <input
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              className="input"
            />
          </Field>
        </div>

        <Preview draft={draft} others={others} currency={currency} holding={holding} />

        {isTrade && (fee === null || tax === null) && gross > 0 && isTaiwanSymbol(symbol) && (
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            手續費以 0.1425% 打 {formatNumber(feeDiscount * 10, 1)} 折、最低 20 元估算
            {type === 'SELL' && '，證交稅依股票或 ETF 稅率計算'}，可直接修改。
          </p>
        )}

        {error && (
          <p role="alert" className="text-sm font-medium text-down">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function Preview({
  draft,
  others,
  currency,
  holding,
}: {
  draft: Omit<Transaction, 'id' | 'realizedGainLoss'>;
  others: Transaction[];
  currency: string;
  holding: { shares: number; avgCost: number } | null;
}) {
  if (!validateTransaction(draft).ok) return null;
  const { type, shares, price, fee, tax = 0 } = draft;
  const gross = shares * price;
  const rows: [string, ReactNode][] = [];
  if (type === 'BUY') {
    const held = holding?.shares ?? 0;
    const avg = (held * (holding?.avgCost ?? 0) + gross + fee + tax) / (held + shares);
    rows.push(['需要付出', formatCurrency(gross + fee + tax, currency)]);
    rows.push(['買進後均價', `${formatNumber(avg)}（${formatShares(held + shares)} 股）`]);
  } else if (type === 'SELL') {
    rows.push(['實際收到', formatCurrency(gross - fee - tax, currency)]);
    if (holding && shares <= holding.shares + 1e-6) {
      const gain = computeRealizedForSell(others, draft);
      rows.push([
        '這筆損益',
        <span className={changeColor(gain)}>{formatCurrency(gain, currency, { signed: true })}</span>,
      ]);
    }
  } else if (type === 'DIVIDEND') {
    rows.push(['實際入帳', formatCurrency(gross - fee - tax, currency)]);
  } else if (holding) {
    const after = type === 'SPLIT' ? holding.shares * shares : holding.shares + shares;
    rows.push(['之後持股', `${formatShares(after)} 股`]);
    rows.push(['之後均價', formatNumber((holding.shares * holding.avgCost) / after)]);
  }
  if (rows.length === 0) return null;
  return (
    <dl className="space-y-1.5 border-t border-slate-200/80 pt-3 text-sm dark:border-zinc-800">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt className="text-slate-500 dark:text-zinc-400">{label}</dt>
          <dd className="num font-num font-semibold text-slate-900 dark:text-zinc-100">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Field({
  label,
  hint,
  action,
  className,
  children,
}: {
  label: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <label className="block">
        <span className="label-caps mb-1.5 block">{label}</span>
        {children}
      </label>
      {action && <div className="absolute right-0 top-0">{action}</div>}
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{hint}</p>}
    </div>
  );
}

function NumberInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <input
      type="number"
      inputMode="decimal"
      step="any"
      min={0}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className="input num font-num"
    />
  );
}

function QuickFill({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-xs font-semibold text-brand hover:underline"
    >
      {children}
    </button>
  );
}
