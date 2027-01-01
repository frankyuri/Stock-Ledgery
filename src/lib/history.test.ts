import { describe, expect, it } from 'vitest';
import { calculateCorrelationMatrix } from './correlationAnalytics';
import { findMissingDividends, findMissingSplits, splitFactorAfter } from './corporateActions';
import { buildPerformance, xirr } from './performance';
import { priceReturns } from './priceReturns';
import { calculateBeta, calculateRiskMetrics } from './riskAnalytics';
import { candle, txn, weekdays } from './testing';

const SPLIT = { date: '2024-06-10', numerator: 10, denominator: 1, ratio: 10 };
const nvda = { symbol: 'NVDA' };

describe('分割與漏記的事件', () => {
  it('帳本有分割紀錄時，之前的股價要乘上倍數', () => {
    const list = [txn('BUY', '2024-06-03', 10, 1200, nvda), txn('SPLIT', '2024-06-10', 10, 0, nvda)];
    expect(splitFactorAfter(list, 'NVDA', '2024-06-03', [SPLIT])).toBe(10);
    expect(splitFactorAfter(list, 'NVDA', '2024-06-10', [SPLIT])).toBe(1);
  });

  it('持有卻沒有分割紀錄，視為已輸入分割後的股數', () => {
    const list = [txn('BUY', '2024-06-03', 100, 120, nvda)];
    expect(splitFactorAfter(list, 'NVDA', '2024-06-03', [SPLIT])).toBe(1);
  });

  it('用買進價判斷帳本是否還沒調整分割', () => {
    const closeOn = () => 120;
    const before = [txn('BUY', '2024-06-03', 10, 1200, nvda)];
    const after = [txn('BUY', '2024-06-03', 100, 121, nvda)];
    expect(findMissingSplits(before, 'NVDA', [SPLIT], closeOn)).toMatchObject([
      { ratio: 10, sharesBefore: 10, likelyUnadjusted: true },
    ]);
    expect(findMissingSplits(after, 'NVDA', [SPLIT], closeOn)[0].likelyUnadjusted).toBe(false);
  });

  it('只提示持有期間沒記到的股利，金額還原成當時的每股股利', () => {
    const list = [
      txn('BUY', '2024-01-02', 10, 500, nvda),
      txn('DIVIDEND', '2024-03-27', 10, 0.04, nvda),
      txn('SPLIT', '2024-06-10', 10, 0, nvda),
    ];
    const events = [
      { date: '2023-12-05', amount: 0.004 },
      { date: '2024-03-05', amount: 0.004 },
      { date: '2024-06-05', amount: 0.004 },
      { date: '2024-09-12', amount: 0.01 },
    ];
    expect(findMissingDividends(list, 'NVDA', events, [SPLIT])).toEqual([
      { symbol: 'NVDA', date: '2024-06-05', amount: 0.04, shares: 10 },
      { symbol: 'NVDA', date: '2024-09-12', amount: 0.01, shares: 100 },
    ]);
  });
});

describe('報酬率', () => {
  it('xirr：一年後多 10% 就是 10%', () => {
    const rate = xirr([
      { date: '2025-01-01', amount: -100 },
      { date: '2026-01-01', amount: 110 },
    ]);
    expect(rate).toBeCloseTo(0.1, 6);
    expect(xirr([{ date: '2025-01-01', amount: -100 }])).toBeNull();
  });

  const closes = (...xs: [string, number][]) => xs.map(([time, close]) => ({ time, close }));
  const history = (c: { time: string; close: number }[], splits: (typeof SPLIT)[] = []) => [
    { symbol: '2330.TW', currency: 'TWD', closes: c, splits },
  ];

  it('時間加權報酬不受加碼金額影響', () => {
    const r = buildPerformance(
      [txn('BUY', '2026-01-05', 100, 100), txn('BUY', '2026-01-07', 900, 110)],
      history(
        closes(['2026-01-05', 100], ['2026-01-06', 110], ['2026-01-07', 110], ['2026-01-08', 121]),
      ),
      'TWD',
      { TWD: 1 },
    );
    expect(r.twr).toBeCloseTo(21, 6);
    expect(r.points.at(-1)).toMatchObject({ value: 121_000, invested: 109_000 });
    expect(r.xirr).toBeNull();
  });

  it('股利算進報酬，分割不會造成假的漲跌', () => {
    const split = { date: '2026-01-07', numerator: 2, denominator: 1, ratio: 2 };
    const r = buildPerformance(
      [
        txn('BUY', '2026-01-05', 100, 100),
        txn('DIVIDEND', '2026-01-06', 100, 5),
        txn('SPLIT', '2026-01-07', 2),
      ],
      history(closes(['2026-01-05', 50], ['2026-01-06', 47.5], ['2026-01-07', 47.5]), [split]),
      'TWD',
      { TWD: 1 },
    );
    expect(r.points.map((p) => p.value)).toEqual([10_000, 9500, 9500]);
    expect(r.twr).toBeCloseTo(0, 6);
  });

  it('沒有歷史價的標的會列出來', () => {
    const r = buildPerformance([txn('BUY', '2026-01-05', 1, 1)], [], 'TWD', { TWD: 1 });
    expect(r.missing).toEqual(['2330.TW']);
  });

  it('期間漲跌以日曆日期計算，資料不夠長就不顯示', () => {
    const daily = weekdays('2026-06-01', 90).map((d, i) => candle(d, 100 + i));
    const last = daily.at(-1)!;
    const at = (label: string) => priceReturns(daily).find((r) => r.label === label)!.value;
    const base = [...daily].reverse().find((c) => c.time <= '2026-09-02')!;
    expect(last.time).toBe('2026-10-02');
    expect(at('近 1 月')).toBeCloseTo((last.close / base.close - 1) * 100, 6);
    expect(at('近 1 年')).toBeNull();
  });
});

describe('兩地休市日不同', () => {
  const days = weekdays('2026-01-05', 120);
  const open = (i: number) => i % 7 !== 3;
  // 上上下下的走勢，兩檔每天的漲跌相同
  const price = (i: number) => 100 * (1 + 0.05 * Math.sin(i / 2)) + i / 10;

  it('休市日沿用前一日收盤，不會算成大跌', () => {
    const flat = days.map((d) => candle(d, 100));
    const gaps = days.filter((_, i) => open(i)).map((d) => candle(d, 50));
    const m = calculateRiskMetrics(
      new Map([
        ['A', 50],
        ['B', 50],
      ]),
      new Map([
        ['A', flat],
        ['B', gaps],
      ]),
    );
    expect(m.cumulativeReturn).toBe(0);
    expect(m.maxDrawdown).toBeCloseTo(0, 9);
  });

  it('相關係數只比共同交易日', () => {
    const a = days.map((d, i) => candle(d, price(i)));
    const b = days.flatMap((d, i) => (open(i) ? [candle(d, price(i) * 2)] : []));
    const r = calculateCorrelationMatrix(
      ['A', 'B'],
      new Map([
        ['A', a],
        ['B', b],
      ]),
    );
    expect(r.matrix[0][1]).toBeCloseTo(1, 2);
  });

  it('beta：每天漲跌是大盤的 1.5 倍就是 1.5；資料太短不算', () => {
    let close = 100;
    const bench = days.map((d, i) => candle(d, price(i)));
    const asset = days.map((d, i) => {
      if (i > 0) close *= 1 + 1.5 * (price(i) / price(i - 1) - 1);
      return candle(d, close);
    });
    expect(calculateBeta(asset, bench)).toBe(1.5);
    expect(calculateBeta(asset.slice(0, 40), bench)).toBeUndefined();
  });
});
