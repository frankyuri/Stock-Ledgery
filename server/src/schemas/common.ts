import { z } from 'zod';
import { round } from '../services/accounting.js';

/** Decimal(20, 8) 的整數位數上限 */
const MAX_DECIMAL = 1e12;

/** 必須是真實存在的日期，例如 2026-02-30 會被拒絕 */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const calendarDate = z
  .string()
  .refine(isCalendarDate, '必須是實際存在的日期，格式為 YYYY-MM-DD');

export const symbolSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1, '股票代碼不可空白')
  .max(16, '股票代碼最多 16 個字元')
  .refine((v) => !v.includes('\0'), '含有不允許的字元');

/** 選填文字：去除頭尾空白，空字串視為 null；PostgreSQL 不接受 NUL 字元 */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `最多 ${max} 個字元`)
    .refine((v) => !v.includes('\0'), '含有不允許的字元')
    .nullable()
    .transform((v) => v || null);

/** 有限數字，取整至資料庫的 8 位小數，讓計算結果與存入的值一致 */
export const decimal8 = z
  .number('必須是有效數字')
  .lt(MAX_DECIMAL, '數值過大')
  .transform((v) => round(v, 8));

export const positive8 = decimal8.refine((v) => v > 0, '必須大於 0');
export const nonNegative8 = decimal8.refine((v) => v >= 0, '不可為負數');

/** 把 zod 錯誤整理成一行可直接顯示的訊息 */
export function describeIssues(error: z.ZodError, limit = 5): string {
  const lines = error.issues
    .slice(0, limit)
    .map((i) => (i.path.length ? `${i.path.join('.')}：${i.message}` : i.message));
  if (error.issues.length > limit) lines.push(`…等 ${error.issues.length} 個問題`);
  return lines.join('；');
}
