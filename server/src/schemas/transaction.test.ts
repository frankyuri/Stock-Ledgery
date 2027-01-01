import { describe, it, expect } from 'vitest';
import {
  transactionBackupSchema,
  transactionInputSchema,
  transactionPatchSchema,
} from './transaction.js';

const valid = {
  symbol: ' 2330.tw ',
  type: 'BUY',
  shares: 1000,
  price: 500,
  tradedAt: '2026-02-28',
};
const accepts = (patch: object) => transactionInputSchema.safeParse({ ...valid, ...patch }).success;

describe('transactionInputSchema', () => {
  it('補齊選填欄位並正規化代碼', () => {
    expect(transactionInputSchema.parse(valid)).toEqual({
      symbol: '2330.TW',
      type: 'BUY',
      shares: 1000,
      price: 500,
      fee: 0,
      tax: 0,
      fxRate: null,
      account: null,
      tradedAt: '2026-02-28',
      note: null,
      clientId: null,
    });
  });

  it.each([
    { shares: 0 },
    { shares: -1 },
    { shares: 1e-9 }, // 存入資料庫會變成 0
    { shares: Number.NaN },
    { shares: Number.POSITIVE_INFINITY },
    { shares: '1000' },
    { price: 0 },
    { price: undefined },
    { type: 'DIVIDEND', price: 0 },
    { type: 'GIFT' },
    { fee: -1 },
    { tax: -1 },
    { fxRate: 0 },
    { tradedAt: '2026-02-30' },
    { tradedAt: '2026-2-3' },
    { symbol: '   ' },
    { symbol: 'A'.repeat(17) },
    { note: 'x'.repeat(501) },
    { account: 'x'.repeat(41) },
    { note: 'a\0b' },
    { shares: 1e11, price: 1e11 },
  ])('拒絕 %j', (patch) => {
    expect(accepts(patch)).toBe(false);
  });

  it.each([
    { type: 'SPLIT', shares: 0.1, price: 0 },
    { type: 'STOCK_DIVIDEND', shares: 100, price: undefined },
    { tradedAt: '2024-02-29' },
    { fxRate: 32.15, account: '永豐金證券', note: 'x'.repeat(500) },
    { fxRate: null, account: null, note: null, clientId: null },
  ])('接受 %j', (patch) => {
    expect(accepts(patch)).toBe(true);
  });
});

describe('transactionPatchSchema', () => {
  it('不會替沒有傳入的欄位補上預設值', () => {
    expect(transactionPatchSchema.parse({ price: 10 })).toEqual({ price: 10 });
  });

  it('保留 null，用來清除欄位', () => {
    expect(transactionPatchSchema.parse({ fxRate: null, note: '' })).toEqual({
      fxRate: null,
      note: null,
    });
  });
});

describe('transactionBackupSchema', () => {
  it('解析 createdAt，並拒絕無效的時間', () => {
    const parsed = transactionBackupSchema.parse({
      ...valid,
      id: 'local-1',
      createdAt: '2026-02-28T01:02:03.004Z',
    });
    expect(parsed.createdAt).toEqual(new Date('2026-02-28T01:02:03.004Z'));
    expect(transactionBackupSchema.safeParse({ ...valid, createdAt: 'yesterday' }).success).toBe(
      false
    );
  });
});
