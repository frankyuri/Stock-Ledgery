import type { Transaction } from '@/types/stock';

const COLUMNS = [
  'id',
  'tradedAt',
  'symbol',
  'type',
  'shares',
  'price',
  'fee',
  'tax',
  'fxRate',
  'account',
  'realizedGainLoss',
  'note',
] as const;

/** 加引號，並避免試算表把 = + - @ 開頭的文字當公式執行 */
function cell(value: string | number | undefined): string {
  if (value == null) return '';
  if (typeof value === 'number') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** 匯出的欄位名稱可以直接再匯入 */
export function transactionsToCsv(transactions: Transaction[]): string {
  const rows = transactions.map((t) => COLUMNS.map((c) => cell(t[c])).join(','));
  // BOM 讓 Excel 以 UTF-8 開啟
  return '\uFEFF' + [COLUMNS.join(','), ...rows].join('\r\n');
}

export function downloadText(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
