import { z } from 'zod';
import { TRANSACTION_TYPES, type TransactionType } from '../services/accounting.js';
import {
  calendarDate,
  nonNegative8,
  optionalText,
  positive8,
  symbolSchema,
} from './common.js';

/** 單筆金額上限，避免已實現損益超出 Decimal(20, 4) */
const MAX_TRADE_AMOUNT = 1e13;

const fields = {
  symbol: symbolSchema,
  type: z.enum(TRANSACTION_TYPES, '交易類型不正確'),
  shares: positive8,
  price: nonNegative8,
  fee: nonNegative8,
  tax: nonNegative8,
  fxRate: positive8.nullable(),
  account: optionalText(40),
  tradedAt: calendarDate,
  note: optionalText(500),
};

/** 需要同時看多個欄位才能判斷的規則 */
function checkCrossFields(
  t: { type: TransactionType; shares: number; price: number },
  ctx: z.RefinementCtx
) {
  const needsPrice = t.type === 'BUY' || t.type === 'SELL' || t.type === 'DIVIDEND';
  if (needsPrice && !(t.price > 0)) {
    ctx.addIssue({ code: 'custom', path: ['price'], message: '必須大於 0' });
  }
  if (t.shares * t.price > MAX_TRADE_AMOUNT) {
    ctx.addIssue({ code: 'custom', path: ['price'], message: '成交金額過大' });
  }
}

const transactionObject = z.object({
  ...fields,
  // 配股與分割沒有價格，允許省略
  price: fields.price.nullish().transform((v) => v ?? 0),
  fee: fields.fee.nullish().transform((v) => v ?? 0),
  tax: fields.tax.nullish().transform((v) => v ?? 0),
  fxRate: fields.fxRate.optional().transform((v) => v ?? null),
  account: fields.account.optional().transform((v) => v ?? null),
  note: fields.note.optional().transform((v) => v ?? null),
  clientId: optionalText(100)
    .optional()
    .transform((v) => v ?? null),
});

/** 新增與批次匯入共用 */
export const transactionInputSchema = transactionObject.superRefine(checkCrossFields);

/** 備份檔中的交易：多帶 id 與 createdAt，用來維持列的身分與輸入順序 */
export const transactionBackupSchema = transactionObject
  .extend({
    id: optionalText(100)
      .optional()
      .transform((v) => v ?? null),
    createdAt: z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), '不是有效的時間')
      .nullish()
      .transform((v) => (v ? new Date(v) : null)),
  })
  .superRefine(checkCrossFields);

/** 修改用：只接受有傳入的欄位，合併後再以 transactionInputSchema 檢查一次 */
export const transactionPatchSchema = z.object(fields).partial();

export type TransactionInput = z.output<typeof transactionInputSchema>;
