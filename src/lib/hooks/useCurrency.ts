import { useCallback } from 'react';
import { convert, type BaseCurrency, type FxRates } from '@/lib/fx';
import { formatNumber } from '@/lib/format';
import { useStockStore } from '@/store/useStockStore';

export type CurrencyType = BaseCurrency;

/** TWD 與 USD 互換。其他幣別請用 lib/fx 的 convert，它在沒有匯率時會回 null */
export function convertCurrency(
  amount: number,
  from: CurrencyType,
  to: CurrencyType,
  fxRate: number = 32.5,
): number {
  return convert(amount, from, to, { USD: fxRate }) ?? 0;
}

const SYMBOLS: Record<string, string> = { TWD: 'NT$ ', USD: '$ ' };

/** 已經是 currency 幣別的金額 */
export function formatAmount(amount: number, currency: string, digits?: number): string {
  const d = digits ?? (currency === 'TWD' ? 0 : 2);
  return `${SYMBOLS[currency] ?? `${currency} `}${formatNumber(amount, d)}`;
}

/** 換算後格式化；沒有匯率時直接以原幣顯示，不會把外幣數字標成台幣 */
export function formatConverted(
  amount: number,
  from: string,
  to: CurrencyType,
  rates: FxRates,
  digits?: number,
): string {
  const value = convert(amount, from, to, rates);
  return value == null ? formatAmount(amount, from, digits) : formatAmount(value, to, digits);
}

export function formatCurrencyWithSymbol(
  amount: number,
  from: CurrencyType,
  to: CurrencyType,
  fxRate: number = 32.5,
  digits?: number,
): string {
  return formatAmount(convertCurrency(amount, from, to, fxRate), to, digits);
}

export function useCurrency() {
  const baseCurrency = useStockStore((s) => s.baseCurrency);
  const fxRates = useStockStore((s) => s.fxRates);
  const fxRate = useStockStore((s) => s.fxRate);
  const setBaseCurrency = useStockStore((s) => s.setBaseCurrency);
  const setFxRate = useStockStore((s) => s.setFxRate);

  /** TWD / USD 金額換算成目前顯示幣別 */
  const convertToBase = useCallback(
    (amount: number, from: CurrencyType = 'TWD'): number =>
      convert(amount, from, baseCurrency, fxRates) ?? 0,
    [baseCurrency, fxRates],
  );

  /** 任何幣別的金額，換算成目前顯示幣別後格式化 */
  const formatMoney = useCallback(
    (amount: number, from: string = 'TWD', digits?: number): string =>
      formatConverted(amount, from, baseCurrency, fxRates, digits),
    [baseCurrency, fxRates],
  );

  return {
    baseCurrency,
    setBaseCurrency,
    fxRate,
    fxRates,
    setFxRate,
    convertToBase,
    formatMoney,
    currencySymbol: baseCurrency === 'TWD' ? 'NT$' : '$',
  };
}
