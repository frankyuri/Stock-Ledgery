import { describe, it, expect } from 'vitest';
import {
  parseCSVToRows,
  sanitizeNumber,
  normalizeDate,
  normalizeSymbol,
  normalizeAction,
  parseBrokerCSV,
} from './brokerParser';
import { decodeStatement } from './brokerParser';
import { transactionsToCsv } from './csv';
import { TwMarket } from './twMarket';
import type { Transaction } from '@/types/stock';

describe('brokerParser Unit Tests', () => {
  describe('Utility functions', () => {
    it('parses CSV with quotes and commas properly', () => {
      const csv = `Date,Symbol,"Note, with comma",Price\n2024-01-01,AAPL,"Bought, test",180.5`;
      const rows = parseCSVToRows(csv);
      expect(rows.length).toBe(2);
      expect(rows[0][2]).toBe('Note, with comma');
      expect(rows[1][2]).toBe('Bought, test');
      expect(rows[1][3]).toBe('180.5');
    });

    it('sanitizes strings with currency symbols and commas to numbers', () => {
      expect(sanitizeNumber('$1,234.50')).toBe(1234.5);
      expect(sanitizeNumber('NT$ 50,000')).toBe(50000);
      expect(sanitizeNumber('(150.25)')).toBe(-150.25);
      expect(sanitizeNumber('')).toBe(0);
    });

    it('normalizes various date formats including ROC calendar year', () => {
      expect(normalizeDate('2024/03/15')).toBe('2024-03-15');
      expect(normalizeDate('2024-03-15')).toBe('2024-03-15');
      expect(normalizeDate('20240315')).toBe('2024-03-15');
      // 113年 = 2024
      expect(normalizeDate('113/03/15')).toBe('2024-03-15');
      expect(normalizeDate('03/15/2024')).toBe('2024-03-15');
    });

    it('normalizes Taiwan stock codes to .TW extension', () => {
      expect(normalizeSymbol('2330')).toBe('2330.TW');
      expect(normalizeSymbol('0050')).toBe('0050.TW');
      expect(normalizeSymbol('2330 台積電')).toBe('2330.TW');
      expect(normalizeSymbol('AAPL')).toBe('AAPL');
      expect(normalizeSymbol('VOO')).toBe('VOO');
    });

    it('normalizes action to BUY or SELL', () => {
      expect(normalizeAction('現買')).toBe('BUY');
      expect(normalizeAction('定額買進')).toBe('BUY');
      expect(normalizeAction('BUY')).toBe('BUY');
      expect(normalizeAction('現賣')).toBe('SELL');
      expect(normalizeAction('賣出')).toBe('SELL');
      expect(normalizeAction('SELL')).toBe('SELL');
    });
  });

  describe('Broker Auto-Detection and Parsing', () => {
    it('detects and parses 永豐金證券 (Sinopac / 大戶投) CSV', () => {
      const csv = `成交日期,市場,委託書號,股票代碼,股票名稱,買賣,成交股數,成交單價,成交價金,手續費,交易稅,淨收付金額
113/03/15,上市,A0001,2330,台積電,現買,"1,000",750.00,750000,1068,0,-751068
113/03/18,上市,A0002,0050,元大台灣50,現買,500,150.00,75000,106,0,-75106`;

      const result = parseBrokerCSV(csv);
      expect(result.broker).toBe('SINOPAC');
      expect(result.totalRows).toBe(2);
      expect(result.validCount).toBe(2);

      const [r1, r2] = result.candidates;
      expect(r1.tradedAt).toBe('2024-03-15');
      expect(r1.symbol).toBe('2330.TW');
      expect(r1.type).toBe('BUY');
      expect(r1.shares).toBe(1000);
      expect(r1.price).toBe(750);
      expect(r1.fee).toBe(1068);

      expect(r2.symbol).toBe('0050.TW');
      expect(r2.shares).toBe(500);
      expect(r2.price).toBe(150);
    });

    it('detects and parses 富邦證券 CSV', () => {
      const csv = `成交日期,委託序號,股票代號,股票名稱,買賣別,成交股數,成交單價,成交金額,手續費,交易稅
2024/04/01,B1234,2454,聯發科,現買,200,1100.0,220000,313,0`;

      const result = parseBrokerCSV(csv);
      expect(result.broker).toBe('FUBON');
      expect(result.candidates[0].symbol).toBe('2454.TW');
      expect(result.candidates[0].shares).toBe(200);
      expect(result.candidates[0].price).toBe(1100);
    });

    it('detects and parses Interactive Brokers (IBKR) CSV', () => {
      const csv = `Date/Time,Symbol,Quantity,T. Price,Comm/Fee
2024-05-10,AAPL,50,185.25,-1.00
2024-05-12,VOO,20,460.00,-1.00`;

      const result = parseBrokerCSV(csv);
      expect(result.broker).toBe('IBKR');
      expect(result.totalRows).toBe(2);
      expect(result.candidates[0].symbol).toBe('AAPL');
      expect(result.candidates[0].shares).toBe(50);
      expect(result.candidates[0].price).toBe(185.25);
      expect(result.candidates[0].fee).toBe(1);
    });

    it('detects and parses Firstrade CSV', () => {
      const csv = `Date,Action,Symbol,Quantity,Price,Commission,Amount
06/15/2024,BUY,NVDA,30,120.00,0,3600.00
06/20/2024,SELL,NVDA,10,135.00,0,1350.00`;

      const result = parseBrokerCSV(csv);
      expect(result.broker).toBe('FIRSTRADE');
      expect(result.totalRows).toBe(2);
      expect(result.candidates[0].type).toBe('BUY');
      expect(result.candidates[0].symbol).toBe('NVDA');
      expect(result.candidates[1].type).toBe('SELL');
      expect(result.candidates[1].shares).toBe(10);
    });

    it('detects duplicates against existing transactions', () => {
      const existing: Transaction[] = [
        {
          id: 'tx-existing-1',
          symbol: '2330.TW',
          type: 'BUY',
          shares: 1000,
          price: 750,
          fee: 1068,
          tradedAt: '2024-03-15',
        },
      ];

      const csv = `成交日期,市場,委託書號,股票代碼,股票名稱,買賣,成交股數,成交單價,成交價金,手續費,交易稅,淨收付金額
113/03/15,上市,A0001,2330,台積電,現買,1000,750.00,750000,1068,0,-751068
113/03/18,上市,A0002,0050,元大台灣50,現買,500,150.00,75000,106,0,-75106`;

      const result = parseBrokerCSV(csv, existing);
      expect(result.totalRows).toBe(2);
      expect(result.duplicateCount).toBe(1);
      expect(result.validCount).toBe(1);

      expect(result.candidates[0].isDuplicate).toBe(true);
      expect(result.candidates[0].duplicateMatchId).toBe('tx-existing-1');
      expect(result.candidates[1].isDuplicate).toBe(false);
    });
  });
});

describe('真實報表會遇到的狀況', () => {
  const market = new TwMarket({
    asOf: '2026-12-31',
    listed: { '2330': '台積電', '00631L': '元大台灣50正2', '00878': '國泰永續高股息' },
    otc: { '00679B': '元大美債20年', '6488': '環球晶' },
    exDividends: [],
  });

  it('看不懂的日期不會變成今天', () => {
    expect(normalizeDate('')).toBe('');
    expect(normalizeDate('待確認')).toBe('');
    expect(normalizeDate('2024/13/45')).toBe('');
    const r = parseBrokerCSV('日期,代號,買賣,股數,價格\n待確認,2330,買,10,500');
    expect(r.candidates[0]).toMatchObject({ isValid: false, validationError: '看不懂日期' });
  });

  it.each([
    ['1130315', '2024-03-15'],
    ['113.03.15', '2024-03-15'],
    ['民國113年3月15日', '2024-03-15'],
    ['99/03/15', '2010-03-15'],
    ['2024年3月15日', '2024-03-15'],
    ['15/03/2024', '2024-03-15'],
    ['03/15/24', '2024-03-15'],
    ['Mar 15, 2024', '2024-03-15'],
    ['15-Mar-2024', '2024-03-15'],
    ['2024-05-10, 10:30:00', '2024-05-10'],
    ['06/15/2024 as of 06/14/2024', '2024-06-15'],
  ])('日期 %s → %s', (raw, expected) => expect(normalizeDate(raw)).toBe(expected));

  it('整份檔案只要有一列日在前，全部都照日在前解讀', () => {
    const r = parseBrokerCSV(
      'Date,Symbol,Action,Quantity,Price\n04/03/2024,AAPL,BUY,1,100\n25/03/2024,AAPL,BUY,1,100',
    );
    expect(r.candidates.map((c) => c.tradedAt)).toEqual(['2024-03-04', '2024-03-25']);
  });

  it('依官方清單分辨上市與上櫃，並還原被 Excel 吃掉的 0', () => {
    expect(normalizeSymbol('00679B', { market })).toBe('00679B.TWO');
    expect(normalizeSymbol('6488', { market })).toBe('6488.TWO');
    expect(normalizeSymbol('00631L', { market })).toBe('00631L.TW');
    expect(normalizeSymbol('6488', { marketText: '上櫃' })).toBe('6488.TWO');
    expect(normalizeSymbol('878', { market })).toBe('00878.TW');
    expect(normalizeSymbol('50')).toBe('0050.TW');
    expect(normalizeSymbol('="0050"')).toBe('0050.TW');
    expect(normalizeSymbol('台積電(2330)')).toBe('2330.TW');
    expect(normalizeSymbol('環球晶', { market })).toBe('6488.TWO');
    expect(normalizeSymbol('BRK B')).toBe('BRK-B');
    expect(normalizeSymbol('700', { currency: 'HKD' })).toBe('0700.HK');
  });

  it('證交稅與手續費分開記', () => {
    const r = parseBrokerCSV(
      `成交日期,市場,委託書號,股票代碼,股票名稱,買賣,成交股數,成交單價,成交價金,手續費,交易稅,淨收付金額
113/03/15,上市,A1,2330,台積電,現賣,"1,000",750,750000,1068,2250,746682`,
    );
    expect(r.candidates[0]).toMatchObject({ type: 'SELL', price: 750, fee: 1068, tax: 2250 });
  });

  it('IBKR：負數量是賣出，只取股票成交列', () => {
    const r = parseBrokerCSV(`Statement,Header,Field Name,Field Value
Statement,Data,Title,Activity Statement
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis
Trades,Data,Order,Stocks,USD,AAPL,"2024-05-10, 10:30:00",50,185.25,186,-9262.5,-1,9263.5
Trades,Data,Order,Stocks,USD,AAPL,"2024-06-10, 10:30:00",-20,195,196,3900,-1.05,-3705
Trades,Data,Order,Forex,USD,USD.TWD,"2024-06-10, 10:30:00",1000,32,,-32000,-2,
Trades,SubTotal,,Stocks,USD,AAPL,,30,,,,-2.05,
Dividends,Header,Currency,Date,Description,Amount
Dividends,Data,USD,2024-08-15,AAPL Cash Dividend,7.5`);
    expect(r.broker).toBe('IBKR');
    expect(r.candidates.map((c) => [c.type, c.shares, c.price, c.fee])).toEqual([
      ['BUY', 50, 185.25, 1],
      ['SELL', 20, 195, 1.05],
    ]);
  });

  it('Schwab：股利不會變成買進，預扣稅併進股利，再投資算買進', () => {
    const r = parseBrokerCSV(`"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"06/03/2024","Buy","VTI","VANGUARD TOTAL","100","$260.00","","-$26,000.00"
"06/27/2024","Qualified Dividend","VTI","VANGUARD TOTAL","","","","$95.00"
"06/27/2024","NRA Tax Adj","VTI","VANGUARD TOTAL","","","","-$28.50"
"06/28/2024","Reinvest Shares","VTI","VANGUARD TOTAL","0.25","$266.00","","-$66.50"
"06/30/2024","Bank Interest","","BANK INT","","","","$1.00"`);
    expect(r.broker).toBe('SCHWAB');
    expect(r.ignoredCount).toBe(1);
    expect(r.errorCount).toBe(0);
    expect(r.candidates.map((c) => [c.type, c.shares, c.price, c.tax])).toEqual([
      ['BUY', 100, 260, undefined],
      ['DIVIDEND', 100, 0.95, 28.5],
      ['BUY', 0.25, 266, undefined],
    ]);
  });

  it('同一天兩筆相同成交，只抵掉帳本裡已經有的那一筆', () => {
    const existing: Transaction[] = [
      { id: 'a', symbol: 'AAPL', type: 'BUY', shares: 1, price: 100, fee: 0, tradedAt: '2024-05-01' },
    ];
    const r = parseBrokerCSV(
      'Date,Symbol,Action,Quantity,Price\n2024-05-01,AAPL,BUY,1,100\n2024-05-01,AAPL,BUY,1,100',
      existing,
    );
    expect(r.candidates.map((c) => c.isDuplicate)).toEqual([true, false]);
  });

  it('Big5 檔案可以正確解碼', () => {
    // 「代號,買賣」的 Big5 位元組
    const big5 = new Uint8Array([0xa5, 0x4e, 0xb8, 0xb9, 0x2c, 0xb6, 0x52, 0xbd, 0xe6]);
    expect(decodeStatement(big5.buffer)).toBe('代號,買賣');
    expect(decodeStatement(new TextEncoder().encode('代號').buffer as ArrayBuffer)).toBe('代號');
  });

  it('自己匯出的 CSV 匯回來內容不變', () => {
    const ledger: Transaction[] = [
      { id: '1', symbol: 'AAPL', type: 'BUY', shares: 10.5, price: 100, fee: 1, fxRate: 32.1, account: 'IB', tradedAt: '2024-05-01', note: '=1+1, "引號"' },
      { id: '2', symbol: '0050.TW', type: 'SPLIT', shares: 4, price: 0, fee: 0, tradedAt: '2025-06-18' },
      { id: '3', symbol: 'AAPL', type: 'DIVIDEND', shares: 10.5, price: 0.25, fee: 0, tax: 0.79, tradedAt: '2024-08-15' },
    ];
    const csv = transactionsToCsv(ledger);
    expect(csv).toContain(`"'=1+1`);
    const r = parseBrokerCSV(csv);
    expect(r.broker).toBe('STOCKTIFY');
    expect(r.errorCount).toBe(0);
    const fields = (t: Partial<Transaction>) => [
      t.symbol, t.type, t.shares, t.price, t.fee, t.tax, t.fxRate, t.account, t.tradedAt, t.note,
    ];
    expect(r.candidates.map(fields)).toEqual(ledger.map(fields));
    expect(parseBrokerCSV(csv, ledger).duplicateCount).toBe(3);
  });
});
