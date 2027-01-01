import type { Candle } from '@/types/stock';

export interface PriceReturn {
  label: string;
  /** 百分比；資料不夠長時為 null */
  value: number | null;
}

const WINDOWS: [label: string, unit: 'day' | 'month', n: number][] = [
  ['近 1 週', 'day', 7],
  ['近 1 月', 'month', 1],
  ['近 3 月', 'month', 3],
  ['近 6 月', 'month', 6],
  ['近 1 年', 'month', 12],
];

function shift(iso: string, unit: 'day' | 'month', n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (unit === 'day') return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
  // 3/31 往前一個月取 2 月最後一天，不會跑到 3 月初
  const lastDay = new Date(Date.UTC(y, m - n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - n, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** 以日曆日期計算各期間的股價漲跌，基準是該日或之前最近一個收盤價 */
export function priceReturns(daily: Candle[]): PriceReturn[] {
  const last = daily[daily.length - 1];
  return WINDOWS.map(([label, unit, n]) => {
    if (!last) return { label, value: null };
    const from = shift(last.time.slice(0, 10), unit, n);
    let base: Candle | undefined;
    for (const c of daily) {
      if (c.time.slice(0, 10) > from) break;
      base = c;
    }
    return { label, value: base?.close ? (last.close / base.close - 1) * 100 : null };
  });
}
