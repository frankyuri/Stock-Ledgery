// 從證交所與櫃買中心的開放資料產生 public/data/tw-market.json
//   node scripts/update-tw-market.mjs
// 櫃買中心不允許瀏覽器跨站讀取，所以在部署時先抓好，前端只讀這份靜態檔。
// 任一來源失敗時保留原檔並以非 0 結束，不會寫出不完整的資料。
import { readFile, writeFile } from 'node:fs/promises';

const OUT = new URL('../public/data/tw-market.json', import.meta.url);
const SOURCES = {
  listed: 'https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL',
  listedEx: 'https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL',
  otc: 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes',
  otcEx: 'https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost',
  holidays: 'https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule',
};

/** 股票、特別股與 ETF；排除權證與可轉債 */
const isStockCode = (code) => /^(\d{4}[A-Z]?|00\d{2,4}[A-Z]?)$/.test(code);

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url} 回應 ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error(`${url} 格式不符`);
  return data;
}

/** 民國 1160104 → 2027-01-04 */
function rocDate(s) {
  const m = /^(\d{3})(\d{2})(\d{2})$/.exec(String(s).trim());
  return m ? `${Number(m[1]) + 1911}-${m[2]}-${m[3]}` : null;
}

const num = (s) => {
  const n = Number(String(s ?? '').replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const names = (rows, codeKey, nameKey) =>
  Object.fromEntries(
    rows
      .map((r) => [String(r[codeKey]).trim(), String(r[nameKey]).trim()])
      .filter(([code, name]) => isStockCode(code) && name)
      .sort(([a], [b]) => a.localeCompare(b)),
  );

const [listedRows, listedExRows, otcRows, otcExRows, holidayRows] = await Promise.all(
  Object.values(SOURCES).map(getJson),
);

const listed = names(listedRows, 'Code', 'Name');
const otc = names(otcRows, 'SecuritiesCompanyCode', 'CompanyName');
if (Object.keys(listed).length < 500 || Object.keys(otc).length < 300) {
  throw new Error('清單筆數異常偏少，保留原檔');
}

const exDividends = [
  ...listedExRows.map((r) => ({
    date: rocDate(r.Date),
    symbol: `${r.Code}.TW`,
    name: r.Name,
    kind: r.Exdividend,
    cash: num(r.CashDividend),
    stock: num(r.StockDividendRatio),
  })),
  ...otcExRows.map((r) => ({
    date: rocDate(r.ExRrightsExDividendDate),
    symbol: `${r.SecuritiesCompanyCode}.TWO`,
    name: r.CompanyName,
    kind: String(r.ExRrightsExDividend).replace('除', ''),
    cash: num(r.CashDividend),
    stock: num(r.StockDividendRatio),
  })),
]
  .filter((r) => r.date && isStockCode(r.symbol.split('.')[0]))
  .sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));

// 表裡也列出「開始交易日」「最後交易日」，那幾天有開盤
const holidays = holidayRows
  .filter((r) => !/(開始|最後)交易日/.test(r.Name))
  .map((r) => rocDate(r.Date))
  .filter(Boolean)
  .sort();

const asOf = rocDate(listedRows[0]?.Date) ?? new Date().toISOString().slice(0, 10);
const next = JSON.stringify({ asOf, holidays, listed, otc, exDividends }) + '\n';
const prev = await readFile(OUT, 'utf8').catch(() => '');
if (prev === next) {
  console.log('沒有變動');
} else {
  await writeFile(OUT, next);
  console.log(
    `上市 ${Object.keys(listed).length} 檔、上櫃 ${Object.keys(otc).length} 檔、除權息 ${exDividends.length} 筆（${asOf}）`,
  );
}
