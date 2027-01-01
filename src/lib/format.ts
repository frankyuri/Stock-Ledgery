/** 同一畫面會同時出現台幣與外幣，符號必須分得出來 */
const CURRENCY_PREFIX: Record<string, string> = {
  TWD: 'NT$ ',
  USD: '$ ',
  HKD: 'HK$ ',
  JPY: 'JP¥ ',
  CNY: 'CN¥ ',
  EUR: '€ ',
  GBP: '£ ',
};

export function formatCurrency(
  value: number,
  currency = 'USD',
  options: { digits?: number; signed?: boolean } = {},
): string {
  const { digits = 2, signed = false } = options;
  const sign = value < 0 ? '-' : signed && value > 0 ? '+' : '';
  const prefix = CURRENCY_PREFIX[currency] ?? `${currency} `;
  return `${sign}${prefix}${formatNumber(Math.abs(value), digits)}`;
}

/** 總額用：台幣不顯示小數 */
export function formatTotal(value: number, currency: string, signed = false): string {
  return formatCurrency(value, currency, { digits: currency === 'TWD' ? 0 : 2, signed });
}

export function formatNumber(value: number, digits = 2): string {
  return new Intl.NumberFormat('zh-Hant', {
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatSigned(value: number, digits = 2): string {
  return `${value > 0 ? '+' : ''}${formatNumber(value, digits)}`;
}

export function formatShares(value: number): string {
  if (Number.isInteger(value)) return formatNumber(value, 0);
  return formatNumber(value, 4);
}

export function formatPercent(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function changeColor(value: number): string {
  if (value > 0) return 'text-up';
  if (value < 0) return 'text-down';
  return 'text-ink-mute dark:text-zinc-400';
}

/** 成交量、市值等大數字：以萬、億、兆表示 */
export function formatLarge(value?: number): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e12) return `${formatNumber(value / 1e12, 2)} 兆`;
  if (abs >= 1e8) return `${formatNumber(value / 1e8, 2)} 億`;
  if (abs >= 1e4) return `${formatNumber(value / 1e4, 1)} 萬`;
  return formatNumber(value, 0);
}
