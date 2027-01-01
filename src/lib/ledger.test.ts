import { describe, expect, it } from 'vitest';
import { replayLedger as replayOnServer } from '../../server/src/services/accounting';
import {
  computeRealizedForSell,
  findNewOversold,
  replayLedger,
  sharesHeldBefore,
  sharesHeldOn,
  sortNewestFirst,
  validateTransaction,
} from './ledger';
import { txn } from './testing';

describe('重播帳本', () => {
  it('配股攤低均價，總成本不變', () => {
    const { holdings } = replayLedger([
      txn('BUY', '2025-01-02', 1000, 110),
      txn('STOCK_DIVIDEND', '2025-08-01', 100),
    ]);
    expect(holdings).toEqual([{ symbol: '2330.TW', shares: 1100, avgCost: 100 }]);
  });

  it('除權後賣光，之後才入帳的配股以零成本計算', () => {
    const sell = txn('SELL', '2025-09-10', 50, 10);
    const r = replayLedger([
      txn('BUY', '2025-01-02', 1000, 100),
      txn('SELL', '2025-08-01', 1000, 100),
      txn('STOCK_DIVIDEND', '2025-09-01', 50),
      sell,
    ]);
    expect(r.transactions.find((t) => t.id === sell.id)?.realizedGainLoss).toBe(500);
    expect(r.holdings).toEqual([]);
  });

  it('賣超時只計算手上有的股數，並回報差額', () => {
    const r = replayLedger([txn('BUY', '2025-01-02', 100, 10), txn('SELL', '2025-02-03', 150, 12)]);
    expect(r.oversold).toMatchObject([{ requested: 150, available: 100 }]);
    expect(r.transactions[1].realizedGainLoss).toBe(200);
    expect(r.holdings).toEqual([]);
  });

  it('同一天先輸入賣出、後輸入買進，不算賣超', () => {
    const r = replayLedger([txn('SELL', '2025-01-02', 100, 12), txn('BUY', '2025-01-02', 100, 10)]);
    expect(r.oversold).toEqual([]);
    expect(r.transactions[0].realizedGainLoss).toBe(200);
  });

  it('分割後股數放大、均價縮小', () => {
    const r = replayLedger([
      txn('BUY', '2024-06-03', 10, 1200, { symbol: 'NVDA' }),
      txn('SPLIT', '2024-06-10', 10, 0, { symbol: 'NVDA' }),
      txn('SELL', '2024-07-01', 40, 130, { symbol: 'NVDA' }),
    ]);
    expect(r.holdings).toEqual([{ symbol: 'NVDA', shares: 60, avgCost: 120 }]);
    expect(r.transactions[2].realizedGainLoss).toBe(400);
  });

  it('每一批都有匯率才提供平均匯率', () => {
    const a = txn('BUY', '2025-01-02', 10, 100, { symbol: 'AAPL', fxRate: 30 });
    const b = txn('BUY', '2025-02-03', 10, 100, { symbol: 'AAPL', fxRate: 32 });
    expect(replayLedger([a, b]).holdings[0].avgFxRate).toBe(31);
    expect(replayLedger([a, { ...b, fxRate: undefined }]).holdings[0].avgFxRate).toBeUndefined();
  });

  it('除息日當天買進，不算除息前持股', () => {
    const list = [txn('BUY', '2025-03-03', 1000, 50), txn('BUY', '2025-03-18', 500, 50)];
    expect(sharesHeldBefore(list, '2330.TW', '2025-03-18')).toBe(1000);
    expect(sharesHeldOn(list, '2330.TW', '2025-03-18')).toBe(1500);
  });

  it('試算尚未寫入的賣出', () => {
    const list = [txn('BUY', '2025-01-02', 100, 10, { fee: 20 })];
    const pending = { ...txn('SELL', '2025-02-03', 50, 12), fee: 5, tax: 2 };
    // 均價 10.2，(12 − 10.2) × 50 − 7
    expect(computeRealizedForSell(list, pending)).toBeCloseTo(83, 6);
  });

  it('只回報新增的賣超，不重複擋舊資料', () => {
    const old = [txn('BUY', '2025-01-02', 100, 10), txn('SELL', '2025-02-03', 150, 12)];
    expect(findNewOversold(old, [...old, txn('BUY', '2025-03-03', 10, 10)])).toEqual([]);
    expect(findNewOversold(old, [...old, txn('SELL', '2025-03-03', 10, 10)])).toHaveLength(1);
  });

  it('同一天的紀錄，後輸入的排在前面', () => {
    const a = txn('BUY', '2025-01-02', 1, 1);
    const b = txn('BUY', '2025-01-02', 2, 1);
    expect(sortNewestFirst([a, b]).map((t) => t.shares)).toEqual([2, 1]);
  });
});

describe('欄位檢查', () => {
  const base = txn('BUY', '2025-01-02', 1, 1);
  it.each([
    [{ tradedAt: '2026-02-30' }, '日期格式需為 YYYY-MM-DD'],
    [{ shares: 0 }, '股數需為正數'],
    [{ price: 0 }, '成交價需為正數'],
    [{ fee: -1 }, '手續費不可為負數'],
    [{ fxRate: 0 }, '匯率需為正數'],
  ])('拒絕 %o', (patch, error) => {
    expect(validateTransaction({ ...base, ...patch })).toEqual({ ok: false, error });
  });

  it('配股與分割不需要成交價', () => {
    expect(validateTransaction({ ...base, type: 'SPLIT', price: 0 })).toEqual({ ok: true });
  });
});

describe('前後端規則一致', () => {
  /** 可重現的亂數 */
  function random(seed: number) {
    let a = seed;
    return () => {
      a = (a * 1664525 + 1013904223) >>> 0;
      return a / 2 ** 32;
    };
  }

  it('300 組隨機帳本，兩邊算出相同的持股、損益與賣超', () => {
    const types = ['BUY', 'BUY', 'BUY', 'SELL', 'SELL', 'DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT'] as const;
    for (let seed = 1; seed <= 300; seed += 1) {
      const next = random(seed);
      const list = Array.from({ length: 14 }, () => {
        const type = types[Math.floor(next() * types.length)];
        return txn(
          type,
          `2025-01-0${1 + Math.floor(next() * 6)}`,
          type === 'SPLIT' ? [2, 0.5, 4][Math.floor(next() * 3)] : 1 + Math.floor(next() * 100),
          type === 'SPLIT' || type === 'STOCK_DIVIDEND' ? 0 : 1 + Math.floor(next() * 500),
          { symbol: next() < 0.7 ? '2330.TW' : 'AAPL', fee: Math.floor(next() * 20), tax: 1 },
        );
      });
      const web = replayLedger(list);
      const server = replayOnServer(list);

      const byId = new Map(server.transactions.map((t) => [t.id, t.realizedGainLoss]));
      for (const t of web.transactions) {
        if (t.type === 'SELL') expect(byId.get(t.id)).toBeCloseTo(t.realizedGainLoss!, 3);
      }
      const sorted = <T extends { symbol: string }>(xs: T[]) =>
        [...xs].sort((a, b) => a.symbol.localeCompare(b.symbol));
      const a = sorted(web.holdings);
      const b = sorted(server.holdings);
      expect(a.map((h) => h.symbol)).toEqual(b.map((h) => h.symbol));
      a.forEach((h, i) => {
        expect(h.shares).toBeCloseTo(b[i].shares, 4);
        expect(h.avgCost).toBeCloseTo(b[i].avgCost, 3);
      });
      expect(web.oversold.map((o) => o.id).sort()).toEqual(server.oversold.map((o) => o.id).sort());
    }
  });
});
