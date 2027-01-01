/** 證交所與櫃買中心的官方清單，由 scripts/update-tw-market.mjs 在部署時產生 */
export interface ExDividend {
  date: string;
  symbol: string;
  name: string;
  /** 息、權、權息 */
  kind: string;
  cash?: number;
  stock?: number;
}

export interface TwMarketData {
  asOf: string;
  /** 今年的休市日；舊版資料檔沒有這欄 */
  holidays?: string[];
  listed: Record<string, string>;
  otc: Record<string, string>;
  exDividends: ExDividend[];
}

export interface TwMatch {
  symbol: string;
  name: string;
  exchange: '上市' | '上櫃';
}

export class TwMarket {
  private byName = new Map<string, string>();

  constructor(readonly data: TwMarketData) {
    for (const [code, name] of Object.entries(data.listed)) this.byName.set(name, `${code}.TW`);
    for (const [code, name] of Object.entries(data.otc)) this.byName.set(name, `${code}.TWO`);
  }

  /** 2330 → 2330.TW、00679B → 00679B.TWO；清單裡沒有就回傳 undefined */
  symbolOf(code: string): string | undefined {
    if (code in this.data.listed) return `${code}.TW`;
    if (code in this.data.otc) return `${code}.TWO`;
    return undefined;
  }

  symbolOfName(name: string): string | undefined {
    return this.byName.get(name.trim());
  }

  nameOf(symbol: string): string | undefined {
    const code = symbol.replace(/\.TWO?$/, '');
    if (symbol.endsWith('.TWO')) return this.data.otc[code];
    if (symbol.endsWith('.TW')) return this.data.listed[code];
    return undefined;
  }

  /** 代號開頭相符優先，其次名稱包含 */
  search(query: string, limit = 8): TwMatch[] {
    const q = query.trim().toUpperCase().replace(/\.TWO?$/, '');
    if (!q) return [];
    const byCode: TwMatch[] = [];
    const byName: TwMatch[] = [];
    const scan = (list: Record<string, string>, suffix: string, exchange: TwMatch['exchange']) => {
      for (const [code, name] of Object.entries(list)) {
        const match = { symbol: `${code}${suffix}`, name, exchange };
        if (code.startsWith(q)) byCode.push(match);
        else if (name.toUpperCase().includes(q)) byName.push(match);
      }
    };
    scan(this.data.listed, '.TW', '上市');
    scan(this.data.otc, '.TWO', '上櫃');
    const len = (m: TwMatch) => m.name.length;
    byCode.sort((a, b) => a.symbol.length - b.symbol.length || a.symbol.localeCompare(b.symbol));
    byName.sort((a, b) => len(a) - len(b));
    return [...byCode, ...byName].slice(0, limit);
  }
}

let cached: Promise<TwMarket | null> | null = null;

/** 只下載一次；失敗時回傳 null，呼叫端退回一般規則 */
export function loadTwMarket(): Promise<TwMarket | null> {
  cached ??= fetch(`${import.meta.env.BASE_URL}data/tw-market.json`)
    .then((res) => (res.ok ? (res.json() as Promise<TwMarketData>) : Promise.reject(res.status)))
    .then((data) => new TwMarket(data))
    .catch(() => {
      cached = null;
      return null;
    });
  return cached;
}
