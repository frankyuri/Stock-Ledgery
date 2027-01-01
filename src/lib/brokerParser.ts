import { guessCurrency } from '@/lib/fx';
import { isValidISODate, sharesHeldBefore } from '@/lib/ledger';
import { todayISO } from '@/lib/date';
import type { TwMarket } from '@/lib/twMarket';
import type { Transaction, TransactionType } from '@/types/stock';

export type BrokerFormat =
  | 'STOCKTIFY'
  | 'SINOPAC'
  | 'FUBON'
  | 'CATHAY'
  | 'YUANTA'
  | 'IBKR'
  | 'FIRSTRADE'
  | 'SCHWAB'
  | 'GENERIC';

export const BROKER_LABELS: Record<BrokerFormat, string> = {
  STOCKTIFY: 'Stocktify 匯出檔',
  SINOPAC: '永豐金證券',
  FUBON: '富邦證券',
  CATHAY: '國泰證券',
  YUANTA: '元大證券',
  IBKR: 'Interactive Brokers',
  FIRSTRADE: 'Firstrade',
  SCHWAB: 'Charles Schwab',
  GENERIC: '一般 CSV',
};

export interface ParsedTransactionCandidate {
  tempId: string;
  /** 看不懂日期時為空字串 */
  tradedAt: string;
  symbol: string;
  type: TransactionType;
  shares: number;
  price: number;
  fee: number;
  tax?: number;
  fxRate?: number;
  account?: string;
  note?: string;
  rawBroker?: BrokerFormat;
  isDuplicate?: boolean;
  duplicateMatchId?: string;
  isValid: boolean;
  validationError?: string;
}

export interface ParseResult {
  broker: BrokerFormat;
  brokerName: string;
  candidates: ParsedTransactionCandidate[];
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  /** 利息、匯款、小計等和持股無關的列 */
  ignoredCount: number;
}

/** 台灣券商常輸出 Big5；先試嚴格的 UTF-8，不合法才當 Big5 解 */
export function decodeStatement(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('big5').decode(buffer);
  }
}

function detectDelimiter(text: string): string {
  const head = text.split(/\r?\n/, 20).join('\n');
  const count = (c: string) => head.split(c).length;
  if (count('\t') > count(',')) return '\t';
  if (count(';') > count(',')) return ';';
  return ',';
}

/** RFC 4180：處理引號內的分隔符號與換行 */
export function parseCSVToRows(content: string): string[][] {
  const text = content.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  const endRow = () => {
    row.push(field.trim());
    field = '';
    if (row.some((f) => f)) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (c === delimiter && !quoted) {
      row.push(field.trim());
      field = '';
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      field += c;
    }
  }
  endRow();
  return rows;
}

/** 去除貨幣符號與千分位；括號與尾端負號視為負數 */
export function sanitizeNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val !== 'string') return 0;
  let s = val.replace(/NT\$?|US\$?|HK\$?|[$¥€£,\s"=]/gi, '');
  if (/^\(.*\)$/.test(s)) s = `-${s.slice(1, -1)}`;
  else if (/^[\d.]+-$/.test(s)) s = `-${s.slice(0, -1)}`;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function isoDate(y: number, m: number, d: number): string {
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidISODate(iso) ? iso : '';
}

/**
 * 轉成 YYYY-MM-DD，看不懂就回傳空字串（不猜成今天）。
 * 支援西元與民國年、1130315、2024年3月15日、Mar 15, 2024、15-Mar-2024。
 * 03/04/2024 這類無法分辨的寫法預設月在前，dayFirst 為 true 時改為日在前。
 */
export function normalizeDate(raw: string, dayFirst = false): string {
  const s = (raw ?? '')
    .trim()
    .replace(/^[="']+|["']+$/g, '')
    .replace(/^民國\s*/, '');
  if (!s) return '';
  let m: RegExpMatchArray | null;

  if ((m = s.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/))) {
    return isoDate(+m[1], +m[2], +m[3]);
  }
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/))) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    return a > 12 || (dayFirst && b <= 12) ? isoDate(y, b, a) : isoDate(y, a, b);
  }
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})(?!\d)/))) return isoDate(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{3})(\d{2})(\d{2})(?!\d)/))) return isoDate(+m[1] + 1911, +m[2], +m[3]);
  if ((m = s.match(/^(\d{2,3})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)/))) {
    // 03/15/24 這種兩位數年份只會出現在美式報表；民國年一定大於 12
    return m[1].length === 2 && +m[1] <= 12
      ? isoDate(+m[3] + 2000, +m[1], +m[2])
      : isoDate(+m[1] + 1911, +m[2], +m[3]);
  }
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/))) {
    return isoDate(+m[3], month(m[1]), +m[2]);
  }
  if ((m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})\.?[-,\s]+(\d{4})/))) {
    return isoDate(+m[3], month(m[2]), +m[1]);
  }
  return '';
}

const TW_CODE = /^(\d{4}[A-Z]?|00\d{2,4}[A-Z]?|\d{5,6}[A-Z]?)$/;

/**
 * 轉成報價用的代號。台股依官方清單決定 .TW 或 .TWO，
 * 沒有清單時看報表的市場欄位，再不行才預設上市。
 */
export function normalizeSymbol(
  raw: string,
  options: { market?: TwMarket | null; marketText?: string; currency?: string } = {},
): string {
  const text = (raw ?? '').trim().toUpperCase().replace(/^[="']+|["']+$/g, '');
  if (!text) return '';
  // BRK.B、BRK B → BRK-B
  const classShare = text.match(/^([A-Z]{1,5})[. /]([A-Z])$/);
  if (classShare) return `${classShare[1]}-${classShare[2]}`;

  let code = text.match(/^[A-Z0-9^][A-Z0-9.=^-]*/)?.[0] ?? '';
  if (!code) {
    // 「台積電(2330)」「台積電 2330」，或只有中文名稱
    code = text.match(/\d{4,6}[A-Z]?/)?.[0] ?? '';
    if (!code) return options.market?.symbolOfName(raw.trim()) ?? '';
  }
  const currency = options.currency?.trim().toUpperCase();
  if (currency === 'HKD' && /^\d{1,5}$/.test(code)) return `${code.padStart(4, '0')}.HK`;
  if (currency === 'JPY' && /^\d{4}$/.test(code)) return `${code}.T`;

  // Excel 會把 0050 存成 50、00878 存成 878
  if (/^\d{2}$/.test(code)) code = `00${code}`;
  else if (/^\d{3}[A-Z]?$/.test(code)) code = `00${code}`;
  if (!TW_CODE.test(code)) return code;
  const known = options.market?.symbolOf(code);
  if (known) return known;
  return /上櫃|櫃買|OTC|TPEX/i.test(options.marketText ?? '') ? `${code}.TWO` : `${code}.TW`;
}

type RowKind = TransactionType | 'TAX';

/** 判斷這一列是什麼；和持股無關（利息、匯款）時回傳 null */
export function normalizeAction(raw: string): RowKind | null {
  const s = (raw ?? '').trim().toUpperCase().replace(/_/g, ' ');
  if (!s) return null;
  if (/REINVEST(MENT)? SHARES/.test(s)) return 'BUY';
  if (/股票股利|配股|STOCK DIV/.test(s)) return 'STOCK_DIVIDEND';
  if (/NRA|WITHH|TAX|扣繳/.test(s)) return 'TAX';
  if (/股利|股息|配息|\bDIV|DIVIDEND/.test(s)) return 'DIVIDEND';
  if (/SPLIT|分割|合併/.test(s)) return 'SPLIT';
  if (/SELL|SOLD|\bSLD\b|賣|^S$/.test(s)) return 'SELL';
  if (/BUY|BOUGHT|\bBOT\b|買|申購|定期定額|^B$/.test(s)) return 'BUY';
  return null;
}

const clean = (h: string) => h.toLowerCase().replace(/["\s_]/g, '');

/** 依關鍵字順序找欄位：先完全相同，再包含 */
function findColumn(headers: string[], keywords: string[], exclude?: RegExp): number {
  for (const k of keywords) {
    const exact = headers.indexOf(k);
    if (exact !== -1) return exact;
    const partial = headers.findIndex((h) => h.includes(k) && !exclude?.test(h));
    if (partial !== -1) return partial;
  }
  return -1;
}

function mapColumns(headers: string[]) {
  return {
    id: headers.indexOf('id'),
    date: findColumn(headers, [
      'tradedat', 'tradedate', '成交日期', '交易日期', '成交日', 'date/time', 'date', '日期',
    ]),
    symbol: findColumn(headers, [
      'symbol', 'ticker', '股票代碼', '股票代號', '商品代碼', '商品代號', '證券代號', '代號', '代碼', '標的', '股票',
    ]),
    name: findColumn(headers, ['股票名稱', '商品名稱', '證券名稱', '名稱', 'description']),
    type: findColumn(headers, [
      'buy/sell', 'action', '買賣別', '委託買賣', '買賣', '交易類別', '交易別', 'type', '類別', '方向', '摘要',
    ]),
    shares: findColumn(headers, ['成交股數', '股數', 'quantity', 'qty', 'shares', '數量']),
    price: findColumn(
      headers,
      ['成交單價', '成交價格', '成交價', 't.price', 'tradeprice', '單價', '價格', 'price'],
      /價金|c\.price/,
    ),
    tax: findColumn(headers, ['證交稅', '交易稅', '代扣稅', '稅', 'tax']),
    amount: findColumn(headers, [
      '淨收付', '收付金額', 'netamount', 'amount', 'proceeds', '成交價金', '成交金額', '金額',
    ]),
    note: findColumn(headers, ['note', 'memo', '備註', '說明']),
    market: findColumn(headers, ['市場', '市場別', 'market']),
    currency: findColumn(headers, ['currency', '幣別']),
    account: findColumn(headers, ['account', '帳戶', '帳號']),
    fxRate: headers.indexOf('fxrate'),
    /** 有的券商把佣金與規費分成兩欄 */
    fees: headers.flatMap((h, i) =>
      (/手續費|佣金|fee/.test(h) || /comm(?!ent|od)/.test(h)) && !/折|rate/.test(h) ? [i] : [],
    ),
  };
}

/** 對帳單前面常有帳號、期間等說明列，往下找到真正的標題列 */
function findHeaderRow(rows: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 200); i++) {
    const c = mapColumns(rows[i].map(clean));
    const hasTarget = c.symbol !== -1 || c.name !== -1;
    if (hasTarget && c.shares !== -1 && (c.price !== -1 || c.amount !== -1)) return i;
  }
  return -1;
}

export function detectBrokerFormat(headers: string[]): BrokerFormat {
  const h = headers.map(clean);
  const has = (...keys: string[]) => keys.every((k) => h.some((x) => x.includes(k)));
  if (has('tradedat', 'realizedgainloss')) return 'STOCKTIFY';
  if (has('委託書號') || has('成交單價', '淨收付')) return 'SINOPAC';
  if (has('委託序號') || has('成交單價', '富邦')) return 'FUBON';
  if (has('商品代碼', '商品名稱', '成交價金')) return 'CATHAY';
  if (has('委託買賣') || has('證交稅', '單價')) return 'YUANTA';
  if (has('symbol', 'comm/fee') || has('ibcommission') || has('t.price')) return 'IBKR';
  if (has('fees&comm')) return 'SCHWAB';
  if (has('action', 'quantity', 'commission')) return 'FIRSTRADE';
  if (has('成交單價', '手續費')) return 'SINOPAC';
  return 'GENERIC';
}

interface Draft extends ParsedTransactionCandidate {
  amount: number;
}

const EMPTY: ParseResult = {
  broker: 'GENERIC',
  brokerName: BROKER_LABELS.GENERIC,
  candidates: [],
  totalRows: 0,
  validCount: 0,
  duplicateCount: 0,
  errorCount: 0,
  ignoredCount: 0,
};

export function parseBrokerCSV(
  content: string,
  existing: Transaction[] = [],
  market?: TwMarket | null,
): ParseResult {
  const rows = parseCSVToRows(content);
  const headerIdx = findHeaderRow(rows);
  if (headerIdx === -1) return EMPTY;

  const header = rows[headerIdx];
  const headers = header.map(clean);
  const broker = detectBrokerFormat(header);
  const col = mapColumns(headers);
  let body = rows.slice(headerIdx + 1);

  // IBKR 活動報表把多個表放在同一檔，用前兩欄標示區段與列的種類
  if (headers[1] === 'header') {
    const discriminator = headers.indexOf('datadiscriminator');
    const category = headers.indexOf('assetcategory');
    body = body.filter(
      (r) =>
        r[0] === header[0] &&
        r[1]?.toLowerCase() === 'data' &&
        (discriminator === -1 || /^(order|trade)$/i.test(r[discriminator] ?? '')) &&
        (category === -1 || /stock|etf/i.test(r[category] ?? '')),
    );
  }

  const at = (row: string[], i: number) => (i === -1 ? '' : (row[i] ?? ''));
  // 只要有一列第一段大於 12，整份檔案就是日在前
  const dayFirst = body.some((r) => {
    const m = at(r, col.date).match(/^"?(\d{1,2})[-/.](\d{1,2})[-/.]\d{4}/);
    return m != null && +m[1] > 12 && +m[2] <= 12;
  });

  const drafts: Draft[] = [];
  const taxes: { symbol: string; date: string; amount: number }[] = [];
  let ignoredCount = 0;

  body.forEach((row, i) => {
    const parsed = parseRow(row, i);
    if (parsed === null) ignoredCount += 1;
    else if (parsed !== 'tax') drafts.push(parsed);
  });

  function parseRow(row: string[], i: number): Draft | 'tax' | null {
    const rawSymbol = at(row, col.symbol) || at(row, col.name);
    const quantity = sanitizeNumber(at(row, col.shares));
    const amount = sanitizeNumber(at(row, col.amount));
    const symbol = normalizeSymbol(rawSymbol, {
      market,
      marketText: at(row, col.market),
      currency: at(row, col.currency),
    });
    const rawDate = at(row, col.date);
    const tradedAt = normalizeDate(rawDate, dayFirst);

    // 小計、總計等沒有日期也沒有代號的列
    if (/合計|小計|總計|^(sub)?total/i.test(row.find((c) => c) ?? '')) return null;
    if (!symbol && !rawDate) return null;

    const rawType = at(row, col.type);
    let type: RowKind | null =
      broker === 'STOCKTIFY' ? (rawType as TransactionType) : normalizeAction(rawType);
    if (col.type === -1 || (!type && !rawType)) type = quantity < 0 ? 'SELL' : 'BUY';
    if (!type) return null;
    if (type === 'TAX') {
      if (!symbol) return null;
      taxes.push({ symbol, date: tradedAt, amount: Math.abs(amount) });
      return 'tax';
    }

    const shares = Math.abs(quantity);
    const price = Math.abs(sanitizeNumber(at(row, col.price)));
    const fee = col.fees.reduce((sum, c) => sum + Math.abs(sanitizeNumber(at(row, c))), 0);
    const tax = Math.abs(sanitizeNumber(at(row, col.tax)));
    const fxRate = sanitizeNumber(at(row, col.fxRate));
    const name = col.symbol === -1 ? '' : at(row, col.name);
    // 匯出時為了防公式在開頭加的單引號要還原
    const note = [name, at(row, col.note).replace(/^'(?=[=+\-@])/, '')].filter(Boolean).join('・');

    return {
      tempId: `row-${i}`,
      tradedAt,
      symbol,
      type,
      shares,
      price: type === 'STOCK_DIVIDEND' || type === 'SPLIT' ? 0 : price,
      fee: Math.round(fee * 1e4) / 1e4,
      tax: tax || undefined,
      fxRate: fxRate || undefined,
      account: at(row, col.account).slice(0, 40) || undefined,
      note: note.slice(0, 500) || undefined,
      rawBroker: broker,
      amount: Math.abs(amount),
      isValid: true,
    };
  }

  fillDividends(drafts, taxes, existing);

  const today = todayISO();
  const remaining = new Map(existing.map((t) => [t.id, t]));
  let duplicateCount = 0;
  let errorCount = 0;
  let validCount = 0;

  const candidates = drafts.map(({ amount: _amount, ...c }): ParsedTransactionCandidate => {
    const error = problemOf(c, today, broker);
    if (error) {
      errorCount += 1;
      return { ...c, isValid: false, validationError: error };
    }
    // 每筆既有紀錄只能抵掉一列，同一天兩筆相同成交不會被誤判
    const match = [...remaining.values()].find(
      (t) =>
        t.symbol === c.symbol &&
        t.tradedAt === c.tradedAt &&
        t.type === c.type &&
        Math.abs(t.shares - c.shares) < 1e-4 &&
        Math.abs(t.price - c.price) < 1e-3,
    );
    if (match) {
      remaining.delete(match.id);
      duplicateCount += 1;
      return { ...c, isDuplicate: true, duplicateMatchId: match.id };
    }
    validCount += 1;
    return { ...c, isDuplicate: false };
  });

  return {
    broker,
    brokerName: BROKER_LABELS[broker],
    candidates,
    totalRows: candidates.length,
    validCount,
    duplicateCount,
    errorCount,
    ignoredCount,
  };
}

function problemOf(
  c: Omit<ParsedTransactionCandidate, 'isValid'>,
  today: string,
  broker: BrokerFormat,
): string | undefined {
  if (!c.symbol) return '找不到股票代號';
  if (!c.tradedAt) return '看不懂日期';
  if (c.tradedAt > today) return '日期在未來';
  // 券商報表的分割列寫的是增加的股數，不是比例，無法直接換算
  if (c.type === 'SPLIT' && broker !== 'STOCKTIFY') return '分割請手動記錄比例';
  if (!(c.shares > 0)) return '缺少股數';
  if (c.type !== 'STOCK_DIVIDEND' && c.type !== 'SPLIT' && !(c.price > 0)) return '缺少價格';
  return undefined;
}

/** 股利列通常只有總金額：用配息前的持股回推每股股利，並併入同一天的預扣稅 */
function fillDividends(
  drafts: Draft[],
  taxes: { symbol: string; date: string; amount: number }[],
  existing: Transaction[],
): void {
  const trades: Transaction[] = [
    ...existing,
    ...drafts.filter((d) => d.type !== 'DIVIDEND' && d.tradedAt).map((d) => ({ ...d, id: d.tempId })),
  ];
  for (const d of drafts) {
    if (d.type !== 'DIVIDEND' || d.amount <= 0 || (d.shares > 0 && d.price > 0)) continue;
    // 查不到持股時以 1 股記總額，金額仍然正確
    d.shares = d.shares || sharesHeldBefore(trades, d.symbol, d.tradedAt) || 1;
    d.price = Math.round((d.amount / d.shares) * 1e6) / 1e6;
  }
  for (const t of taxes) {
    const target = drafts.find(
      (d) => d.type === 'DIVIDEND' && d.symbol === t.symbol && d.tradedAt === t.date,
    );
    if (target) target.tax = Math.round(((target.tax ?? 0) + t.amount) * 100) / 100;
  }
}

/** 需要補匯率的外幣與最早日期 */
export function missingFx(candidates: ParsedTransactionCandidate[]): Map<string, string> {
  const need = new Map<string, string>();
  for (const c of candidates) {
    const currency = guessCurrency(c.symbol);
    if (!c.isValid || c.fxRate || currency === 'TWD') continue;
    if (c.type === 'STOCK_DIVIDEND' || c.type === 'SPLIT') continue;
    const from = need.get(currency);
    if (!from || c.tradedAt < from) need.set(currency, c.tradedAt);
  }
  return need;
}
