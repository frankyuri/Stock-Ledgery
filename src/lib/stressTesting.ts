/**
 * 投資組合情境壓力測試引擎 (Portfolio Stress Testing Engine)
 * 模擬歷史重大黑天鵝事件與極端市場衝擊對投資組合當前部位的潛在回撤與虧損試算
 */

export interface StressScenario {
  id: string;
  name: string;
  period: string;
  description: string;
  marketImpact: {
    usMarket: number; // 美股大盤跌幅 % (e.g. -50.8)
    twMarket: number; // 台股大盤跌幅 % (e.g. -53.2)
    techSector: number; // 科技股衝擊 % (e.g. -60.0)
    defensiveSector: number; // 防禦型/高股息衝擊 % (e.g. -25.0)
    bondCash: number; // 債券/現金避險資產變動 % (e.g. +5.0)
  };
  durationMonths: number;
  recoveryMonths: number;
}

export const HISTORICAL_SCENARIOS: StressScenario[] = [
  {
    id: 'GFC_2008',
    name: '2008 全球金融海嘯',
    period: '2007/10 ~ 2009/03',
    description: '雷曼兄弟倒閉引發全球流動性枯竭，標普500大跌50.8%，台股重挫53.2%，全球股市系統性大崩盤。',
    marketImpact: {
      usMarket: -50.8,
      twMarket: -53.2,
      techSector: -52.0,
      defensiveSector: -32.0,
      bondCash: 8.5,
    },
    durationMonths: 17,
    recoveryMonths: 48,
  },
  {
    id: 'COVID_2020',
    name: '2020 疫情崩跌',
    period: '2020/02 ~ 2020/03',
    description: '全球供應鏈中斷與封城危機，美股一個月內觸發4次熔斷，但其後因無限QE而快速強力反彈。',
    marketImpact: {
      usMarket: -33.9,
      twMarket: -28.5,
      techSector: -25.0,
      defensiveSector: -30.0,
      bondCash: 3.0,
    },
    durationMonths: 1.5,
    recoveryMonths: 5,
  },
  {
    id: 'RATE_HIKE_2022',
    name: '2022 通膨與升息',
    period: '2022/01 ~ 2022/10',
    description: '40年最高通膨迫使聯準會激進升息，成長型科技股與加密資產大幅去槓桿，股債雙殺。',
    marketImpact: {
      usMarket: -25.4,
      twMarket: -32.1,
      techSector: -37.5,
      defensiveSector: -12.0,
      bondCash: -13.0,
    },
    durationMonths: 10,
    recoveryMonths: 14,
  },
  {
    id: 'DOTCOM_2000',
    name: '2000 網路泡沫',
    period: '2000/03 ~ 2002/10',
    description: '科技股估值全面破滅，那斯達克跌幅達78%，台股跌幅67%，傳統價值型與傳產股相對具防禦力。',
    marketImpact: {
      usMarket: -49.1,
      twMarket: -67.4,
      techSector: -78.0,
      defensiveSector: -18.0,
      bondCash: 12.0,
    },
    durationMonths: 31,
    recoveryMonths: 72,
  },
];

export interface HoldingStressItem {
  symbol: string;
  name: string;
  marketValue: number;
  weight: number; // 0 ~ 100
  beta: number;
  estimatedReturnPct: number; // % e.g. -42.5
  estimatedLossAmount: number; // e.g. 150000
}

export interface ScenarioResult {
  scenario: StressScenario;
  portfolioLossPct: number; // 投組整體預估跌幅 %
  portfolioLossAmount: number; // 預估虧損金額
  projectedEndingValue: number; // 衝擊後預估殘存淨值
  resilienceRating: 'A' | 'B' | 'C' | 'D';
  resilienceDesc: string;
  items: HoldingStressItem[];
}

/**
 * 依據標的代號推估資產類別與風險敏感度
 */
export function estimateAssetRiskProfile(symbol: string): {
  isTaiwan: boolean;
  isTechOrGrowth: boolean;
  isDefensiveOrDividend: boolean;
  isBondOrCash: boolean;
  defaultBeta: number;
} {
  const s = symbol.toUpperCase().trim();
  const isTaiwan = s.endsWith('.TW') || s.endsWith('.TWO');

  if (s === 'CASH' || s.startsWith('BND') || s.startsWith('AGG') || s.startsWith('TLT') || /^00\d+B\.TWO?$/.test(s)) {
    return { isTaiwan, isTechOrGrowth: false, isDefensiveOrDividend: false, isBondOrCash: true, defaultBeta: 0.1 };
  }

  // 高股息或防禦型
  const defensiveSymbols = ['0056.TW', '00878.TW', '00713.TW', '00919.TW', 'VIG', 'SCHD', 'KO', 'JNJ', 'PG', 'PEP'];
  if (defensiveSymbols.includes(s)) {
    return { isTaiwan, isTechOrGrowth: false, isDefensiveOrDividend: true, isBondOrCash: false, defaultBeta: 0.75 };
  }

  // 科技成長股
  const techSymbols = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'GOOGL', 'AMZN', 'META', 'QQQ', 'SOXX', 'SMH', '2330.TW', '2454.TW', '0052.TW'];
  if (techSymbols.includes(s) || /2330|2454|3034|2379/i.test(s)) {
    return { isTaiwan, isTechOrGrowth: true, isDefensiveOrDividend: false, isBondOrCash: false, defaultBeta: 1.25 };
  }

  return { isTaiwan, isTechOrGrowth: false, isDefensiveOrDividend: false, isBondOrCash: false, defaultBeta: 1.0 };
}

/**
 * 執行特定壓力測試劇本計算
 */
export function evaluateStressScenario(
  scenario: StressScenario,
  /** beta 為個股相對所屬市場（台股對加權、其餘對 S&P 500）的實測值 */
  holdings: Array<{ symbol: string; name?: string; marketValue: number; beta?: number }>,
): ScenarioResult {
  const totalMarketValue = holdings.reduce((sum, h) => sum + h.marketValue, 0);

  if (totalMarketValue <= 0 || holdings.length === 0) {
    return {
      scenario,
      portfolioLossPct: 0,
      portfolioLossAmount: 0,
      projectedEndingValue: 0,
      resilienceRating: 'A',
      resilienceDesc: '未建立持股或市值為零',
      items: [],
    };
  }

  let totalLoss = 0;
  const items: HoldingStressItem[] = [];

  for (const h of holdings) {
    const profile = estimateAssetRiskProfile(h.symbol);
    const measured = h.beta != null && Number.isFinite(h.beta);
    const beta = measured ? h.beta! : profile.defaultBeta;
    const weight = (h.marketValue / totalMarketValue) * 100;

    const marketDrop = profile.isTaiwan
      ? scenario.marketImpact.twMarket
      : scenario.marketImpact.usMarket;

    let estimatedReturnPct: number;
    if (profile.isBondOrCash) {
      estimatedReturnPct = scenario.marketImpact.bondCash;
    } else if (measured) {
      // 有實測 Beta：大盤跌幅 × 個股對「自己所屬市場」的敏感度
      estimatedReturnPct = marketDrop * Math.max(0, Math.min(2.5, beta));
    } else if (profile.isTechOrGrowth) {
      // 沒有實測值時用當年的類股跌幅，類股數字已含高波動，不再乘 Beta
      estimatedReturnPct = Math.min(marketDrop, scenario.marketImpact.techSector);
    } else if (profile.isDefensiveOrDividend) {
      estimatedReturnPct = Math.max(marketDrop, scenario.marketImpact.defensiveSector);
    } else {
      estimatedReturnPct = marketDrop;
    }
    // 跌幅下限防禦 -95%
    estimatedReturnPct = Math.max(-95, Math.min(50, estimatedReturnPct));

    const estimatedLossAmount = h.marketValue * (estimatedReturnPct / 100);
    totalLoss += estimatedLossAmount;

    items.push({
      symbol: h.symbol,
      name: h.name || h.symbol,
      marketValue: h.marketValue,
      weight: Math.round(weight * 10) / 10,
      beta: Math.round(beta * 100) / 100,
      estimatedReturnPct: Math.round(estimatedReturnPct * 10) / 10,
      estimatedLossAmount: Math.round(estimatedLossAmount),
    });
  }

  const portfolioLossPct = (totalLoss / totalMarketValue) * 100;
  const projectedEndingValue = Math.max(0, totalMarketValue + totalLoss);

  // 評級邏輯：依預估跌幅給予 A ~ D 韌性等級
  let resilienceRating: 'A' | 'B' | 'C' | 'D' = 'B';
  let resilienceDesc = '跌幅接近一般股票投組。';

  if (portfolioLossPct > -20) {
    resilienceRating = 'A';
    resilienceDesc = '跌幅明顯小於大盤。';
  } else if (portfolioLossPct > -35) {
    resilienceRating = 'B';
    resilienceDesc = '跌幅和大盤差不多。';
  } else if (portfolioLossPct > -48) {
    resilienceRating = 'C';
    resilienceDesc = '跌幅偏大，成長股比重較高。';
  } else {
    resilienceRating = 'D';
    resilienceDesc = '跌幅很大，持股過度集中在高波動標的。';
  }

  return {
    scenario,
    portfolioLossPct: Math.round(portfolioLossPct * 10) / 10,
    portfolioLossAmount: Math.round(totalLoss),
    projectedEndingValue: Math.round(projectedEndingValue),
    resilienceRating,
    resilienceDesc,
    items: items.sort((a, b) => b.marketValue - a.marketValue),
  };
}
