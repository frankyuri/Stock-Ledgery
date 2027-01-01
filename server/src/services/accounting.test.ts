import { describe, it, expect } from 'vitest';
import {
  computeRealizedForSell,
  findNewlyOversold,
  planBatch,
  recalculateAllRealizedGains,
  reconcileHoldings,
  replayLedger,
  type TransactionData,
  type TransactionType,
} from './accounting.js';

let seq = 0;

/** 依呼叫順序給予遞增的 createdAt，等同使用者的輸入順序 */
function txn(
  type: TransactionType,
  tradedAt: string,
  shares: number,
  price = 0,
  extra: Partial<TransactionData> = {}
): TransactionData {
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

const realizedOf = (txns: TransactionData[], id: string) =>
  replayLedger(txns).transactions.find((t) => t.id === id)?.realizedGainLoss;

describe('加權平均成本', () => {
  it('多次買進時手續費與稅額計入成本', () => {
    const holdings = reconcileHoldings([
      txn('BUY', '2026-01-01', 1000, 500, { fee: 20 }),
      txn('BUY', '2026-01-02', 1000, 600, { fee: 15, tax: 5 }),
    ]);
    expect(holdings).toEqual([{ symbol: '2330.TW', shares: 2000, avgCost: 550.02 }]);
  });

  it('賣出損益扣除手續費與交易稅', () => {
    const sell = txn('SELL', '2026-01-10', 5, 200, { fee: 5, tax: 3 });
    const txns = [txn('BUY', '2026-01-01', 10, 150, { fee: 5 }), sell];
    // 成本 150.5；(200 - 150.5) * 5 - 5 - 3
    expect(realizedOf(txns, sell.id)).toBe(239.5);
    expect(reconcileHoldings(txns)).toEqual([{ symbol: '2330.TW', shares: 5, avgCost: 150.5 }]);
  });

  it('全部賣出後不留持股，之後重新買進的成本不受影響', () => {
    const closed = [txn('BUY', '2026-01-01', 20, 200), txn('SELL', '2026-01-05', 20, 250)];
    expect(reconcileHoldings(closed)).toEqual([]);
    expect(reconcileHoldings([...closed, txn('BUY', '2026-02-01', 1, 300)])).toEqual([
      { symbol: '2330.TW', shares: 1, avgCost: 300 },
    ]);
  });

  it('均價不會因逐筆四捨五入而累積誤差', () => {
    const txns = Array.from({ length: 300 }, (_, i) =>
      txn('BUY', '2026-01-01', 3, i % 2 ? 0.00007 : 0.00011)
    );
    // 若每一步都取到小數 4 位，會得到 0.0001
    expect(reconcileHoldings(txns)[0].avgCost).toBe(0.00009);
  });
});

describe('同一天的交易順序', () => {
  it.each([
    ['先買後賣', ['BUY', 'SELL']],
    ['先賣後買', ['SELL', 'BUY']],
  ] as const)('沒有庫存時當沖（輸入順序：%s）都會歸零', (_label, order) => {
    const txns = order.map((type) => txn(type, '2026-03-02', 1000, type === 'BUY' ? 100 : 110));
    const { holdings, oversold, transactions } = replayLedger(txns);
    expect(holdings).toEqual([]);
    expect(oversold).toEqual([]);
    expect(transactions.find((t) => t.type === 'SELL')!.realizedGainLoss).toBe(10_000);
  });

  it('結果與 id 的字母順序無關', () => {
    for (const [buyId, sellId] of [
      ['a', 'b'],
      ['b', 'a'],
    ]) {
      const txns = [
        txn('BUY', '2026-03-02', 10, 100, { id: buyId }),
        txn('SELL', '2026-03-02', 10, 110, { id: sellId }),
      ];
      expect(replayLedger(txns)).toMatchObject({ holdings: [], oversold: [] });
    }
  });

  it('已有庫存時先賣後買，賣出以原本的成本計算', () => {
    const sell = txn('SELL', '2026-03-02', 10, 120);
    const txns = [txn('BUY', '2026-01-01', 10, 100), sell, txn('BUY', '2026-03-02', 10, 110)];
    expect(realizedOf(txns, sell.id)).toBe(200);
    expect(reconcileHoldings(txns)).toEqual([{ symbol: '2330.TW', shares: 10, avgCost: 110 }]);
  });

  it('庫存不足的賣出延後到當天買進之後', () => {
    const sell = txn('SELL', '2026-03-02', 15, 120);
    const txns = [txn('BUY', '2026-01-01', 10, 100), sell, txn('BUY', '2026-03-02', 10, 110)];
    expect(realizedOf(txns, sell.id)).toBe(225); // 均價 105
    expect(replayLedger(txns).oversold).toEqual([]);
  });

  it('以 createdAt 決定順序，缺少時使用陣列順序', () => {
    const base = txn('BUY', '2026-01-01', 10, 100);
    const sell = txn('SELL', '2026-03-02', 10, 120);
    const buy = txn('BUY', '2026-03-02', 10, 200);
    expect(realizedOf([buy, base, sell], sell.id)).toBe(200); // createdAt：先賣

    const noTime = [buy, base, sell].map((t) => ({ ...t, createdAt: undefined }));
    expect(realizedOf(noTime, sell.id)).toBe(-300); // 陣列順序：先買，均價 150
  });

  it('不會更動傳入的資料', () => {
    const txns = [txn('SELL', '2026-03-02', 1, 1), txn('BUY', '2026-03-01', 1, 1)];
    const copy = structuredClone(txns);
    replayLedger(txns);
    expect(txns).toEqual(copy);
  });
});

describe('公司行動', () => {
  it('分割與反向分割調整股數與均價，總成本不變', () => {
    const buy = txn('BUY', '2026-01-01', 100, 400);
    expect(reconcileHoldings([buy, txn('SPLIT', '2026-02-01', 4)])).toEqual([
      { symbol: '2330.TW', shares: 400, avgCost: 100 },
    ]);
    expect(reconcileHoldings([buy, txn('SPLIT', '2026-02-01', 0.1)])).toEqual([
      { symbol: '2330.TW', shares: 10, avgCost: 4000 },
    ]);
  });

  it('同一天的分割先於買賣，不受輸入順序影響', () => {
    const txns = [
      txn('BUY', '2026-01-01', 100, 400),
      txn('SELL', '2026-02-01', 400, 110),
      txn('SPLIT', '2026-02-01', 4),
    ];
    expect(replayLedger(txns)).toMatchObject({ holdings: [], oversold: [] });
    expect(realizedOf(txns, txns[1].id)).toBe(4000);
  });

  it('同一天先分割再配股', () => {
    const txns = [
      txn('BUY', '2026-01-01', 100, 40),
      txn('STOCK_DIVIDEND', '2026-02-01', 50),
      txn('SPLIT', '2026-02-01', 2),
    ];
    expect(reconcileHoldings(txns)).toEqual([{ symbol: '2330.TW', shares: 250, avgCost: 16 }]);
  });

  it('配股攤低均價，總成本不變', () => {
    const txns = [txn('BUY', '2026-01-01', 1000, 110), txn('STOCK_DIVIDEND', '2026-07-01', 100)];
    expect(reconcileHoldings(txns)).toEqual([{ symbol: '2330.TW', shares: 1100, avgCost: 100 }]);
  });

  it('現金股利不影響持股、成本與已實現損益', () => {
    const dividend = txn('DIVIDEND', '2026-07-01', 1000, 5, { fee: 10, tax: 100 });
    const txns = [txn('BUY', '2026-01-01', 1000, 100), dividend];
    expect(reconcileHoldings(txns)).toEqual([{ symbol: '2330.TW', shares: 1000, avgCost: 100 }]);
    expect(realizedOf(txns, dividend.id)).toBeNull();
  });
});

describe('超賣', () => {
  it('回報賣出當下可賣的股數', () => {
    const sell = txn('SELL', '2026-01-02', 11, 100);
    const { oversold, holdings } = replayLedger([txn('BUY', '2026-01-01', 10, 100), sell]);
    expect(oversold).toEqual([
      { id: sell.id, symbol: '2330.TW', tradedAt: '2026-01-02', requested: 11, available: 10 },
    ]);
    expect(holdings).toEqual([]);
  });

  it('浮點誤差在容差內不算超賣', () => {
    const txns = [
      txn('BUY', '2026-01-01', 0.1, 100),
      txn('BUY', '2026-01-01', 0.2, 100),
      txn('SELL', '2026-01-02', 0.3, 100),
    ];
    expect(replayLedger(txns)).toMatchObject({ holdings: [], oversold: [] });
  });

  it('補登較早的賣出會使後面的賣出變成超賣', () => {
    const before = [txn('BUY', '2026-01-01', 10, 100), txn('SELL', '2026-03-01', 10, 120)];
    const after = [...before, txn('SELL', '2026-02-01', 5, 110)];
    const fresh = findNewlyOversold(replayLedger(before).oversold, replayLedger(after).oversold);
    expect(fresh).toMatchObject([{ id: before[1].id, requested: 10, available: 5 }]);
  });
});

describe('相容的既有函式', () => {
  it('recalculateAllRealizedGains 依日期回傳並重算損益', () => {
    const sell = txn('SELL', '2026-01-10', 5, 200);
    const buy = txn('BUY', '2026-01-01', 10, 150);
    const result = recalculateAllRealizedGains([sell, buy]);
    expect(result.map((t) => t.id)).toEqual([buy.id, sell.id]);
    expect(result.map((t) => t.realizedGainLoss)).toEqual([null, 250]);
  });

  it('computeRealizedForSell 可試算目前或過去日期的賣出', () => {
    const txns = [txn('BUY', '2026-01-01', 10, 100), txn('BUY', '2026-03-01', 10, 200)];
    const pending = { symbol: '2330.TW', shares: 10, price: 180, fee: 0, tax: 10 };
    expect(computeRealizedForSell(txns, pending)).toEqual({
      realizedGainLoss: 290,
      holdingBeforeSell: { symbol: '2330.TW', shares: 20, avgCost: 150 },
    });
    expect(computeRealizedForSell(txns, { ...pending, tradedAt: '2026-02-01' })).toEqual({
      realizedGainLoss: 790,
      holdingBeforeSell: { symbol: '2330.TW', shares: 10, avgCost: 100 },
    });
  });
});

describe('planBatch 批次匯入', () => {
  const ids = (list: TransactionData[]) => list.map((t) => t.id);
  const rejectedIds = (plan: ReturnType<typeof planBatch>) =>
    plan.rejected.map((r) => r.transaction.id);

  it('檔案由新到舊排列時，賣出不會被誤判為超賣', () => {
    const sell = txn('SELL', '2026-02-01', 10, 120);
    const buy = txn('BUY', '2026-01-01', 10, 100);
    const plan = planBatch([], [sell, buy]);
    expect(ids(plan.accepted)).toEqual([sell.id, buy.id]);
    expect(plan.rejected).toEqual([]);
    expect(plan.replay.holdings).toEqual([]);
  });

  it('只拒絕超賣的那幾筆，其餘照常寫入', () => {
    const buy = txn('BUY', '2026-01-01', 10, 100);
    const tooMany = txn('SELL', '2026-01-02', 50, 110);
    const ok = txn('SELL', '2026-01-03', 4, 110);
    const noHolding = txn('SELL', '2026-01-03', 1, 10, { symbol: 'AAPL' });
    const plan = planBatch([], [buy, tooMany, ok, noHolding]);
    expect(ids(plan.accepted)).toEqual([buy.id, ok.id]);
    expect(rejectedIds(plan)).toEqual([tooMany.id, noHolding.id]);
    expect(plan.rejected[0].cause).toMatchObject({ requested: 50, available: 10 });
    expect(plan.replay.holdings).toEqual([{ symbol: '2330.TW', shares: 6, avgCost: 100 }]);
  });

  it('拒絕會使既有賣出變成超賣的補登賣出，只拒絕必要的筆數', () => {
    const existing = [txn('BUY', '2026-01-01', 10, 100), txn('SELL', '2026-06-01', 7, 120)];
    const first = txn('SELL', '2026-02-01', 3, 110);
    const second = txn('SELL', '2026-03-01', 3, 110);
    const plan = planBatch(existing, [first, second]);
    expect(ids(plan.accepted)).toEqual([first.id]);
    expect(rejectedIds(plan)).toEqual([second.id]);
    expect(plan.rejected[0].cause.id).toBe(existing[1].id);
    expect(plan.replay.oversold).toEqual([]);
  });

  it('跨過分割時以換算後的股數判斷要拒絕幾筆', () => {
    const existing = [
      txn('BUY', '2026-01-01', 10, 100),
      txn('SPLIT', '2026-04-01', 4),
      txn('SELL', '2026-06-01', 32, 30),
    ];
    const first = txn('SELL', '2026-02-01', 2, 110);
    const second = txn('SELL', '2026-03-01', 2, 110);
    const plan = planBatch(existing, [first, second]);
    expect(ids(plan.accepted)).toEqual([first.id]);
  });

  it('拒絕會使既有賣出變成超賣的反向分割', () => {
    const existing = [txn('BUY', '2026-01-01', 10, 100), txn('SELL', '2026-06-01', 5, 120)];
    const split = txn('SPLIT', '2026-03-01', 0.1);
    expect(rejectedIds(planBatch(existing, [split]))).toEqual([split.id]);
  });

  it('多筆既有賣出受影響時，釋出的股數可以共用，不會多拒絕', () => {
    const existing = [
      txn('BUY', '2026-01-01', 10, 100),
      txn('SELL', '2026-06-01', 5, 120),
      txn('SELL', '2026-06-02', 3, 120),
    ];
    const first = txn('SELL', '2026-02-01', 2, 110);
    const second = txn('SELL', '2026-03-01', 4, 110);
    const plan = planBatch(existing, [first, second]);
    expect(ids(plan.accepted)).toEqual([first.id]);
    expect(plan.replay).toMatchObject({ holdings: [], oversold: [] });
  });

  it('大量互相牽連的資料也能在短時間內完成', () => {
    const existing = [
      txn('BUY', '2026-01-01', 2000, 1),
      ...Array.from({ length: 2000 }, () => txn('SELL', '2026-06-01', 1, 1)),
    ];
    const sells = Array.from({ length: 1000 }, () => txn('SELL', '2026-02-01', 1, 1));
    const splits = Array.from({ length: 1000 }, () => txn('SPLIT', '2026-03-01', 0.999));
    const start = performance.now();
    const plan = planBatch(existing, [...sells, ...splits]);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(plan.accepted).toEqual([]);
    expect(plan.replay.oversold).toEqual([]);
  });

  it('既有帳本原本就超賣時，補登買進仍可寫入', () => {
    const existing = [txn('SELL', '2026-01-05', 10, 100)];
    const buy = txn('BUY', '2026-01-01', 4, 90);
    const plan = planBatch(existing, [buy]);
    expect(ids(plan.accepted)).toEqual([buy.id]);
  });
});
