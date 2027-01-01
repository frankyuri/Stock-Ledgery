import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatLarge } from './format';
import { getTaiwanMarketStatus, getUSMarketStatus, usCalendar } from './marketStatus';
import { lotStep } from './rebalanceAnalytics';
import { cashFlow, quantityText } from './transactionView';
import { txn } from './testing';
import { TwMarket } from './twMarket';

const DATA = {
  asOf: '2026-12-31',
  holidays: ['2027-01-01'],
  listed: { '2330': '台積電', '2337': '旺宏', '0050': '元大台灣50' },
  otc: { '6488': '環球晶', '00679B': '元大美債20年' },
  exDividends: [],
};

describe('台股清單', () => {
  const market = new TwMarket(DATA);

  it('分辨上市與上櫃', () => {
    expect(market.symbolOf('2330')).toBe('2330.TW');
    expect(market.symbolOf('00679B')).toBe('00679B.TWO');
    expect(market.symbolOf('9999')).toBeUndefined();
    expect(market.nameOf('6488.TWO')).toBe('環球晶');
    expect(market.nameOf('6488.TW')).toBeUndefined();
  });

  it('代號開頭相符的排在名稱相符之前', () => {
    expect(market.search('233').map((m) => m.symbol)).toEqual(['2330.TW', '2337.TW']);
    expect(market.search('元大').map((m) => m.symbol)).toEqual(['0050.TW', '00679B.TWO']);
  });
});

describe('搜尋', () => {
  const remote = vi.hoisted(() => vi.fn());

  beforeEach(() => {
    vi.resetModules();
    remote.mockReset();
    vi.doMock('@/services/yahoo', () => ({ yahooSearch: remote }));
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => DATA }));
  });

  const search = async (q: string) =>
    (await (await import('@/services/stocks')).searchTickers(q)).map((r) => `${r.symbol} ${r.name}`);

  it('合併官方清單與 Yahoo，同代號只留一筆並用中文名稱', async () => {
    remote.mockResolvedValue([
      { symbol: '2330.TW', name: 'Taiwan Semiconductor', exchange: 'TAI' },
      { symbol: 'TSM', name: 'TSMC ADR', exchange: 'NYQ' },
    ]);
    expect(await search('2330')).toEqual(['2330.TW 台積電', 'TSM TSMC ADR']);
  });

  it('Yahoo 連不上時仍可搜尋台股；都沒有結果才回報錯誤', async () => {
    remote.mockRejectedValue(new Error('offline'));
    expect(await search('環球')).toEqual(['6488.TWO 環球晶']);
    await expect(search('AAPL')).rejects.toThrow('offline');
  });
});

describe('開盤狀態', () => {
  const tw = (iso: string) => getTaiwanMarketStatus(DATA.holidays, new Date(iso)).statusText;
  const us = (iso: string) => getUSMarketStatus(new Date(iso)).statusText;

  it('台股：國定假日與週末休市', () => {
    expect(tw('2027-01-01T10:00:00+08:00')).toBe('休市');
    expect(tw('2027-01-02T10:00:00+08:00')).toBe('休市');
    expect(tw('2027-01-04T08:45:00+08:00')).toBe('試撮中');
    expect(tw('2027-01-04T09:00:00+08:00')).toBe('開盤中');
    expect(tw('2027-01-04T13:30:00+08:00')).toBe('已收盤');
  });

  it('美股：日光節約時間與提早收盤', () => {
    expect(us('2026-07-01T13:30:00Z')).toBe('開盤中');
    expect(us('2026-12-01T13:30:00Z')).toBe('盤前');
    expect(us('2026-11-27T17:30:00Z')).toBe('開盤中');
    expect(us('2026-11-27T18:30:00Z')).toBe('盤後');
    expect(us('2026-11-26T15:00:00Z')).toBe('休市');
  });

  // 對照紐約證交所公布的 2026、2027 年行事曆
  it('美股固定假日', () => {
    expect(usCalendar(2026)).toEqual({
      holidays: [
        '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
        '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
      ],
      halfDays: ['2026-11-27', '2026-12-24'],
    });
    expect(usCalendar(2027)).toEqual({
      holidays: [
        '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31',
        '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
      ],
      halfDays: ['2027-11-26'],
    });
    expect(usCalendar(2028).holidays).not.toContain('2027-12-31');
  });
});

describe('顯示', () => {
  it('整張交易只影響台股', () => {
    expect(lotStep('2330.TW', 'ROUND_LOT')).toBe(1000);
    expect(lotStep('00679B.TWO', 'ROUND_LOT')).toBe(1000);
    expect(lotStep('AAPL', 'ROUND_LOT')).toBe(1);
    expect(lotStep('2330.TW', 'FRACTIONAL_OR_ODD')).toBe(1);
  });

  it('現金進出含手續費與稅；配股與分割沒有金額', () => {
    expect(cashFlow(txn('BUY', '2026-01-05', 10, 100, { fee: 20 }))).toBe(-1020);
    expect(cashFlow(txn('SELL', '2026-01-05', 10, 100, { fee: 20, tax: 3 }))).toBe(977);
    expect(cashFlow(txn('DIVIDEND', '2026-01-05', 10, 5, { tax: 2 }))).toBe(48);
    expect(cashFlow(txn('SPLIT', '2026-01-05', 4))).toBeNull();
    expect(quantityText({ type: 'SPLIT', shares: 4 })).toBe('1 股變 4 股');
  });

  it('大數字以萬、億、兆表示', () => {
    expect(formatLarge(26_279_000)).toBe('2,627.9 萬');
    expect(formatLarge(3_450_000_000)).toBe('34.5 億');
    expect(formatLarge(5_000_000_000_000)).toBe('5 兆');
    expect(formatLarge(undefined)).toBe('—');
  });
});
