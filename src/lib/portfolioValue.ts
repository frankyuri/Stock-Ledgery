import type { PortfolioHolding } from '@/types/stock';
import { convert, type FxRates } from './fx';

/** 已換算成同一幣別的持股，權重、加總一律用這個 */
export interface ValuedHolding extends PortfolioHolding {
  /** 以下皆為 base 幣別 */
  valueBase: number;
  costBase: number;
  gainBase: number;
  dayChangeBase: number;
  /** 市值佔比 0–100 */
  weight: number;
  /** 匯率造成的損益；沒有記錄成交匯率時為 undefined */
  fxGainBase?: number;
}

export interface PortfolioValuation {
  base: string;
  holdings: ValuedHolding[];
  totalValue: number;
  totalCost: number;
  totalGain: number;
  totalGainPercent: number;
  dayChange: number;
  dayChangePercent: number;
  /** 匯差損益合計，只計算有成交匯率的部位 */
  fxGain: number;
  hasFxGain: boolean;
  /** 沒有匯率、未計入合計的幣別 */
  missingCurrencies: string[];
}

export function valuePortfolio(
  holdings: PortfolioHolding[],
  base: string,
  rates: FxRates,
): PortfolioValuation {
  const missing = new Set<string>();
  const valued: ValuedHolding[] = [];

  for (const h of holdings) {
    const rate = convert(1, h.currency, base, rates);
    if (rate == null) {
      missing.add(h.currency);
      continue;
    }
    const cost = h.shares * h.avgCost;
    const nowTwd = convert(1, h.currency, 'TWD', rates);
    const twdToBase = convert(1, 'TWD', base, rates);
    const fxGainBase =
      h.avgFxRate != null && h.currency !== 'TWD' && nowTwd != null && twdToBase != null
        ? cost * (nowTwd - h.avgFxRate) * twdToBase
        : undefined;
    valued.push({
      ...h,
      valueBase: h.marketValue * rate,
      costBase: cost * rate,
      gainBase: (h.marketValue - cost) * rate,
      dayChangeBase: h.change * h.shares * rate,
      weight: 0,
      fxGainBase,
    });
  }

  const sum = (pick: (h: ValuedHolding) => number) => valued.reduce((s, h) => s + pick(h), 0);
  const totalValue = sum((h) => h.valueBase);
  const totalCost = sum((h) => h.costBase);
  const totalGain = totalValue - totalCost;
  const dayChange = sum((h) => h.dayChangeBase);
  const prevValue = totalValue - dayChange;
  for (const h of valued) h.weight = totalValue > 0 ? (h.valueBase / totalValue) * 100 : 0;
  valued.sort((a, b) => b.valueBase - a.valueBase);

  return {
    base,
    holdings: valued,
    totalValue,
    totalCost,
    totalGain,
    totalGainPercent: totalCost > 0 ? (totalGain / totalCost) * 100 : 0,
    dayChange,
    dayChangePercent: prevValue > 0 ? (dayChange / prevValue) * 100 : 0,
    fxGain: sum((h) => h.fxGainBase ?? 0),
    hasFxGain: valued.some((h) => h.fxGainBase != null),
    missingCurrencies: [...missing],
  };
}
