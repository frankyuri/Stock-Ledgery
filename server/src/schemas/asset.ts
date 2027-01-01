import { z } from 'zod';
import { round } from '../services/accounting.js';
import { calendarDate, optionalText } from './common.js';

/** 資產金額可為負（例如負債），上限對應 Decimal(20, 4) */
const money = z
  .number('必須是有效數字')
  .gt(-1e15, '數值過大')
  .lt(1e15, '數值過大')
  .nullish()
  .transform((v) => round(v ?? 0, 4));

/** 新增快照與備份匯入共用 */
export const assetInputSchema = z.object({
  date: calendarDate,
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .min(1, '幣別不可空白')
    .max(8, '幣別最多 8 個字元')
    .nullish()
    .transform((v) => v ?? 'TWD'),
  cash: money,
  securities: money,
  other: money,
  note: optionalText(2000)
    .optional()
    .transform((v) => v ?? null),
});
