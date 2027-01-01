/**
 * 匯率換算。所有匯率以「1 單位外幣 = 多少 TWD」儲存。
 * 預設值只在還沒抓到即時匯率時使用；實際匯率由 useFxSync 每日更新到 store。
 */
export type FxRates = Record<string, number>;

export const DEFAULT_FX_RATES: FxRates = {
  TWD: 1,
  USD: 32.5,
  HKD: 32.5 / 7.8,
  JPY: 32.5 / 155,
  EUR: 32.5 * 1.08,
  CNY: 32.5 / 7.2,
  GBP: 32.5 * 1.27,
};

/** Yahoo 以英鎊便士報價倫敦股票（GBp / GBX = 1/100 GBP） */
function normalize(currency: string): { code: string; scale: number } {
  if (currency === 'GBp' || currency === 'GBX') return { code: 'GBP', scale: 0.01 };
  return { code: currency.toUpperCase(), scale: 1 };
}

function rateToTwd(currency: string, rates: FxRates): number | null {
  const { code, scale } = normalize(currency);
  if (code === 'TWD') return scale;
  const r = rates[code] ?? DEFAULT_FX_RATES[code];
  return r != null && Number.isFinite(r) && r > 0 ? r * scale : null;
}

/**
 * 換算 amount 從 from 到 to。沒有該幣別的匯率時回傳 null，
 * 由呼叫端決定略過或提示，避免把外幣數字直接當成台幣。
 */
export function convert(
  amount: number,
  from: string,
  to: string,
  rates: FxRates = DEFAULT_FX_RATES,
): number | null {
  if (!Number.isFinite(amount)) return null;
  if (from === to) return amount;
  const a = rateToTwd(from, rates);
  const b = rateToTwd(to, rates);
  if (a == null || b == null) return null;
  return (amount * a) / b;
}

export function isSupported(currency: string, rates: FxRates = DEFAULT_FX_RATES): boolean {
  return rateToTwd(currency, rates) != null;
}

/** 由代號後綴推測計價幣別，報價抓不到時使用 */
export function guessCurrency(symbol: string): string {
  if (/\.TWO?$/i.test(symbol)) return 'TWD';
  if (/\.HK$/i.test(symbol)) return 'HKD';
  if (/\.T$/i.test(symbol)) return 'JPY';
  if (/\.(SS|SZ)$/i.test(symbol)) return 'CNY';
  if (/\.L$/i.test(symbol)) return 'GBp';
  if (/\.(DE|PA|AS|MI|MC|BR)$/i.test(symbol)) return 'EUR';
  return 'USD';
}

export function isTaiwanSymbol(symbol: string): boolean {
  return /\.TWO?$/i.test(symbol);
}

export const SUPPORTED_BASE_CURRENCIES = ['TWD', 'USD'] as const;
export type BaseCurrency = (typeof SUPPORTED_BASE_CURRENCIES)[number];
