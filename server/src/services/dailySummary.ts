import { round, type Holding } from './accounting.js';
import { currencyOfSymbol } from './currency.js';
import type { Quote } from './market.js';

interface Totals {
  value: number;
  cost: number;
  change: number;
}

const amount = (n: number) => round(n, 0).toLocaleString('en-US');
const signed = (n: number) => `${round(n, 0) >= 0 ? '+' : ''}${amount(n)}`;
const percent = (part: number, whole: number) =>
  `${whole > 0 ? round((part / whole) * 100, 2) : 0}%`;

/** 今日變動以昨日市值為基準、累計損益以成本為基準 */
const describe = (t: Totals) => ({
  change: `${signed(t.change)} (${percent(t.change, t.value - t.change)})`,
  gain: `${signed(t.value - t.cost)} (${percent(t.value - t.cost, t.cost)})`,
});

/**
 * 產生收盤日報內文。
 *
 * @param rates 各幣別兌台幣匯率。所有持股幣別都有匯率時換算成台幣加總；
 *              只要缺任何一個，就改列各幣別小計，不同幣別絕不直接相加。
 */
export function buildDailySummaryText(params: {
  userName: string;
  holdings: readonly Holding[];
  quotes: ReadonlyMap<string, Quote>;
  rates: Readonly<Record<string, number>>;
  now?: Date;
}): string {
  const { userName, holdings, quotes, rates, now = new Date() } = params;

  const byCurrency = new Map<string, Totals>();
  let unquoted = 0;
  for (const h of holdings) {
    const q = quotes.get(h.symbol);
    if (!q) unquoted += 1;
    // 不轉大寫：Yahoo 以 GBp 表示便士，與 GBP 差 100 倍
    const currency = q?.currency ?? currencyOfSymbol(h.symbol);
    const totals = byCurrency.get(currency) ?? { value: 0, cost: 0, change: 0 };
    totals.value += h.shares * (q?.price ?? h.avgCost);
    totals.cost += h.shares * h.avgCost;
    totals.change += h.shares * (q?.change ?? 0);
    byCurrency.set(currency, totals);
  }

  const rateOf = (currency: string) => (currency === 'TWD' ? 1 : rates[currency]);
  const missing = [...byCurrency.keys()].filter((c) => !(rateOf(c) > 0));

  const lines = [
    `📅 日期：${now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })}`,
    `👤 用戶：${userName}`,
    `───────────────`,
  ];

  if (missing.length === 0) {
    const total: Totals = { value: 0, cost: 0, change: 0 };
    for (const [currency, t] of byCurrency) {
      const rate = rateOf(currency);
      total.value += t.value * rate;
      total.cost += t.cost * rate;
      total.change += t.change * rate;
    }
    const text = describe(total);
    lines.push(
      `💰 總持股市值：NT$${amount(total.value)}`,
      `📈 今日變動：${text.change}`,
      `🎯 累計總損益：${text.gain}`
    );
    const foreign = [...byCurrency.keys()].filter((c) => c !== 'TWD');
    if (foreign.length > 0) {
      lines.push(`💱 換算匯率：${foreign.map((c) => `${c} ${round(rateOf(c), 4)}`).join('、')}`);
    }
  } else {
    lines.push(`⚠️ 缺少 ${missing.join('、')} 匯率，以下依幣別分開列示`);
    for (const [currency, t] of byCurrency) {
      const text = describe(t);
      lines.push(
        `【${currency}】市值 ${amount(t.value)}`,
        `\u3000今日 ${text.change}`,
        `\u3000損益 ${text.gain}`
      );
    }
  }

  lines.push(`───────────────`, `持股家數：${holdings.length} 檔`);
  if (unquoted > 0) lines.push(`（其中 ${unquoted} 檔暫無報價，以成本計算）`);
  lines.push(`祝您投資順利！📈`);
  return lines.join('\n');
}
