import type { Candle, Transaction, TransactionType } from '@/types/stock';

let seq = 0;

/** 測試用交易：依呼叫順序給遞增的建立時間 */
export function txn(
  type: TransactionType,
  tradedAt: string,
  shares: number,
  price = 0,
  extra: Partial<Transaction> = {},
): Transaction {
  seq += 1;
  return {
    id: `t${seq}`,
    symbol: '2330.TW',
    type,
    shares,
    price,
    fee: 0,
    tradedAt,
    createdAt: new Date(1_700_000_000_000 + seq).toISOString(),
    ...extra,
  };
}

export function candle(time: string, close: number): Candle {
  return { time, open: close, high: close, low: close, close, volume: 1 };
}

/** 從某日起連續 n 個平日 */
export function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); out.length < n; t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() % 6 !== 0) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
