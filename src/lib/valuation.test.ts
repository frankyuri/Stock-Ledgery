import { describe, expect, it } from 'vitest';
import type { AssetSnapshot, PortfolioHolding } from '@/types/stock';
import { ledgerTotals } from './ledgerTotals';
import { buildAutoSnapshots, netWorthSeries } from './netWorth';
import { valuePortfolio } from './portfolioValue';
import { overseasIncomeOfYear, withheldDividendTax } from './taxAnalytics';
import { txn } from './testing';

const RATES = { TWD: 1, USD: 32 };

function holding(
  symbol: string,
  currency: string,
  shares: number,
  avgCost: number,
  price: number,
  change: number,
  avgFxRate?: number,
): PortfolioHolding {
  const marketValue = shares * price;
  const gainLoss = marketValue - shares * avgCost;
  return {
    symbol,
    name: symbol,
    currency,
    shares,
    avgCost,
    price,
    change,
    changePercent: 0,
    marketValue,
    gainLoss,
    gainLossPercent: 0,
    avgFxRate,
  };
}

describe('持股估值', () => {
  const list = [
    holding('AAPL', 'USD', 10, 100, 150, 2, 30),
    holding('2330.TW', 'TWD', 1000, 500, 600, 10),
  ];

  it('不同幣別先換算再加總', () => {
    const v = valuePortfolio(list, 'TWD', RATES);
    expect(v.totalValue).toBe(648_000);
    expect(v.totalCost).toBe(532_000);
    expect(v.totalGain).toBe(116_000);
    expect(v.dayChange).toBe(10_640);
    expect(v.dayChangePercent).toBeCloseTo((10_640 / 637_360) * 100, 6);
    expect(v.holdings.map((h) => h.symbol)).toEqual(['2330.TW', 'AAPL']);
    expect(v.holdings[1].weight).toBeCloseTo(7.4074, 3);
  });

  it('匯差 = 成本 ×（現在匯率 − 買進匯率）', () => {
    expect(valuePortfolio(list, 'TWD', RATES).fxGain).toBe(2000);
    expect(valuePortfolio(list, 'USD', RATES).fxGain).toBeCloseTo(62.5, 6);
  });

  it('沒有匯率的幣別不計入，並列出來', () => {
    const v = valuePortfolio([...list, holding('ABC.XX', 'XYZ', 1, 1, 1, 0)], 'TWD', RATES);
    expect(v.totalValue).toBe(648_000);
    expect(v.missingCurrencies).toEqual(['XYZ']);
  });
});

describe('帳本合計', () => {
  it('優先用成交日匯率；淨投入 = 買進 − 賣出 − 股利', () => {
    const us = { symbol: 'AAPL' };
    const t = ledgerTotals(
      [
        txn('BUY', '2025-01-02', 10, 100, { ...us, fee: 1, fxRate: 30 }),
        txn('SELL', '2025-06-02', 5, 120, { ...us, fee: 1, fxRate: 32, realizedGainLoss: 98.5 }),
        txn('DIVIDEND', '2025-08-15', 5, 1, { ...us, tax: 1.5 }),
      ],
      'TWD',
      { TWD: 1, USD: 33 },
    );
    expect(t.realized).toBe(98.5 * 32);
    expect(t.dividends).toBeCloseTo(3.5 * 33, 6);
    expect(t.netInvested).toBeCloseTo(1001 * 30 - 599 * 32 - 3.5 * 33, 6);
    expect(t.fees).toBe(62);
    expect(t.taxes).toBeCloseTo(49.5, 6);
  });
});

describe('淨值曲線', () => {
  const snap = (
    date: string,
    currency: string,
    cash: number,
    securities: number,
    extra: Partial<AssetSnapshot> = {},
  ): AssetSnapshot => ({ id: date + currency, date, currency, cash, securities, other: 0, ...extra });

  it('某幣別當天沒記錄時沿用上一筆', () => {
    const { points } = netWorthSeries(
      [
        snap('2026-01-05', 'TWD', 100, 200),
        snap('2026-01-06', 'USD', 10, 0),
        snap('2026-01-07', 'TWD', 100, 250),
      ],
      'TWD',
      RATES,
    );
    expect(points.map((p) => p.value)).toEqual([300, 620, 670]);
  });

  it('自動快照沿用現金，不覆蓋今天手動記的', () => {
    const today = '2026-01-08';
    const assets = [snap('2026-01-05', 'TWD', 100, 200), snap(today, 'USD', 10, 5)];
    const made = buildAutoSnapshots(
      assets,
      new Map([
        ['TWD', 300],
        ['USD', 99],
      ]),
      today,
      '自動',
    );
    expect(made).toEqual([
      { date: today, currency: 'TWD', cash: 100, securities: 300, other: 0, note: '自動', auto: true },
    ]);
  });
});

describe('稅', () => {
  it('台股單筆滿 2 萬才扣補充保費，美股預扣三成', () => {
    expect(withheldDividendTax('2330.TW', 'TWD', 19_999)).toBe(0);
    expect(withheldDividendTax('2330.TW', 'TWD', 20_000)).toBe(422);
    expect(withheldDividendTax('5483.TWO', 'TWD', 100_000)).toBe(2110);
    expect(withheldDividendTax('AAPL', 'USD', 100)).toBe(30);
    expect(withheldDividendTax('0700.HK', 'HKD', 100)).toBe(0);
  });

  it('海外所得只算當年、非台股，以成交日匯率換算', () => {
    const us = { symbol: 'AAPL' };
    const r = overseasIncomeOfYear(
      [
        txn('SELL', '2026-03-02', 1, 1, { ...us, fxRate: 30, realizedGainLoss: 100 }),
        txn('SELL', '2026-04-01', 1, 1, { ...us, realizedGainLoss: -20 }),
        txn('DIVIDEND', '2026-05-15', 10, 1, { ...us, tax: 3 }),
        txn('SELL', '2025-12-31', 1, 1, { ...us, realizedGainLoss: 999 }),
        txn('SELL', '2026-03-02', 1, 1, { realizedGainLoss: 999 }),
      ],
      2026,
      RATES,
    );
    expect(r).toEqual({ gain: 3000 - 640, dividends: 320 });
  });
});
