import type { Transaction } from '@/types/stock';
import { formatShares } from './format';
import { dividendNet } from './ledger';

/** 這筆讓現金增加或減少多少（原幣）；配股與分割不動現金 */
export function cashFlow(t: Transaction): number | null {
  const tax = t.tax ?? 0;
  switch (t.type) {
    case 'BUY':
      return -(t.shares * t.price + t.fee + tax);
    case 'SELL':
      return t.shares * t.price - t.fee - tax;
    case 'DIVIDEND':
      return dividendNet(t);
    default:
      return null;
  }
}

export function quantityText(t: Pick<Transaction, 'type' | 'shares'>): string {
  return t.type === 'SPLIT' ? `1 股變 ${formatShares(t.shares)} 股` : `${formatShares(t.shares)} 股`;
}
