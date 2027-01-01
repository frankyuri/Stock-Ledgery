import { describe, it, expect } from 'vitest';
import { buildDailySummaryText } from './dailySummary.js';
import type { Quote } from './market.js';

const quote = (symbol: string, price: number, change: number, currency: string): [string, Quote] => [
  symbol,
  { symbol, name: symbol, price, change, changePercent: 0, previousClose: price - change, currency },
];

const build = (
  holdings: Array<[string, number, number]>,
  quotes: Array<[string, Quote]>,
  rates: Record<string, number>
) =>
  buildDailySummaryText({
    userName: '測試',
    holdings: holdings.map(([symbol, shares, avgCost]) => ({ symbol, shares, avgCost })),
    quotes: new Map(quotes),
    rates,
    now: new Date('2026-03-01T17:00:00Z'), // 台灣時間已是隔天
  });

describe('buildDailySummaryText', () => {
  it('先換算成台幣再加總', () => {
    const text = build(
      [
        ['2330.TW', 1000, 500],
        ['AAPL', 10, 100],
      ],
      [quote('2330.TW', 600, 10, 'TWD'), quote('AAPL', 200, 5, 'USD')],
      { TWD: 1, USD: 32 }
    );
    // 600,000 + 2,000 * 32；成本 500,000 + 1,000 * 32；今日 10,000 + 50 * 32
    expect(text).toContain('總持股市值：NT$664,000');
    expect(text).toContain('今日變動：+11,600 (1.78%)');
    expect(text).toContain('累計總損益：+132,000 (24.81%)');
    expect(text).toContain('USD 32');
    expect(text).toContain('日期：2026-03-02');
  });

  it('缺少任一匯率時改列各幣別小計，不相加', () => {
    const text = build(
      [
        ['2330.TW', 1000, 500],
        ['VOD.L', 10, 100],
      ],
      [quote('2330.TW', 600, 10, 'TWD'), quote('VOD.L', 90, -1, 'GBp')],
      { TWD: 1, USD: 32 }
    );
    expect(text).toContain('缺少 GBp 匯率');
    expect(text).toContain('【TWD】市值 600,000');
    expect(text).toContain('【GBp】市值 900');
    expect(text).not.toContain('總持股市值');
  });

  it('沒有報價時註明以成本計算，上櫃股票視為台幣', () => {
    const text = build([['6488.TWO', 1000, 400]], [], { TWD: 1 });
    expect(text).toContain('總持股市值：NT$400,000');
    expect(text).toContain('1 檔暫無報價');
  });
});
