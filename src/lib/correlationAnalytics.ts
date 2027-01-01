import type { Candle } from '@/types/stock';

export interface CorrelationPair {
  symbolA: string;
  symbolB: string;
  correlation: number;
  description: string;
  riskLevel: 'high_positive' | 'moderate_positive' | 'neutral' | 'hedging';
}

export interface CorrelationMatrixResult {
  symbols: string[];
  matrix: number[][]; // [row][col] where row & col correspond to symbols
  averageCorrelation: number;
  pairs: CorrelationPair[];
  highRiskPairs: CorrelationPair[];
  hedgingPairs: CorrelationPair[];
}

export interface HealthScorePillars {
  diversification: number; // 0 ~ 100 分散度
  riskControl: number; // 0 ~ 100 波動與回撤防禦
  efficiency: number; // 0 ~ 100 報酬效率 (Sharpe/Beta)
  resilience: number; // 0 ~ 100 壓力韌性與結構
}

export interface PortfolioHealthScore {
  overallScore: number; // 0 ~ 100
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  gradeTitle: string;
  pillars: HealthScorePillars;
  strengths: string[];
  warnings: string[];
  recommendations: string[];
}

/**
 * 計算標的之間的皮爾森相關係數矩陣 (Pearson Correlation Matrix)
 */
export function calculateCorrelationMatrix(
  symbols: string[],
  candleMap: Map<string, Candle[]>,
): CorrelationMatrixResult {
  if (symbols.length === 0) {
    return {
      symbols: [],
      matrix: [],
      averageCorrelation: 0,
      pairs: [],
      highRiskPairs: [],
      hedgingPairs: [],
    };
  }

  // 1. 各標的的收盤價，以日期為 key
  const prices = new Map<string, Map<string, number>>();
  for (const sym of symbols) {
    const map = new Map<string, number>();
    for (const c of candleMap.get(sym) ?? []) {
      if (c.close != null && c.close > 0) map.set(c.time, c.close);
    }
    prices.set(sym, map);
  }

  // 2. 兩兩比較時只取雙方都有開盤的日子。補 0 會讓台美股的相關係數被假日稀釋
  const pairedReturns = (a: string, b: string): [number[], number[]] => {
    const pa = prices.get(a)!;
    const pb = prices.get(b)!;
    const common = [...pa.keys()].filter((d) => pb.has(d)).sort();
    const ra: number[] = [];
    const rb: number[] = [];
    for (let i = 1; i < common.length; i++) {
      ra.push(pa.get(common[i])! / pa.get(common[i - 1])! - 1);
      rb.push(pb.get(common[i])! / pb.get(common[i - 1])! - 1);
    }
    return [ra, rb];
  };

  // 3. 計算 Pearson 相關係數
  const n = symbols.length;
  const matrix: number[][] = Array.from({ length: n }, () => Array(n).fill(1));
  const pairs: CorrelationPair[] = [];
  let offDiagonalSum = 0;
  let offDiagonalCount = 0;

  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      if (i === j) {
        matrix[i][j] = 1.0;
        continue;
      }

      const symA = symbols[i];
      const symB = symbols[j];
      const [retsA, retsB] = pairedReturns(symA, symB);

      const corr = computePearson(retsA, retsB);
      matrix[i][j] = corr;
      matrix[j][i] = corr;

      offDiagonalSum += corr;
      offDiagonalCount++;

      let riskLevel: CorrelationPair['riskLevel'] = 'neutral';
      let description = '';

      if (corr >= 0.75) {
        riskLevel = 'high_positive';
        description = '高度同向同步，遇市場系統風險時幾乎同時回撤，無明顯風險分散效果';
      } else if (corr >= 0.4) {
        riskLevel = 'moderate_positive';
        description = '中度正相關，同向趨勢居多，具部分族群連動性';
      } else if (corr <= 0.1) {
        riskLevel = 'hedging';
        description = '低度或負相關，兩者走勢獨立或互補，能有效平滑投組整體波動';
      } else {
        riskLevel = 'neutral';
        description = '弱相關，具備穩健的風險分散特性';
      }

      pairs.push({
        symbolA: symA,
        symbolB: symB,
        correlation: corr,
        description,
        riskLevel,
      });
    }
  }

  // 按相關係數由高到低排序
  pairs.sort((a, b) => b.correlation - a.correlation);

  const averageCorrelation =
    offDiagonalCount > 0
      ? Math.round((offDiagonalSum / offDiagonalCount) * 100) / 100
      : 0;

  const highRiskPairs = pairs.filter((p) => p.correlation >= 0.75);
  const hedgingPairs = pairs.filter((p) => p.correlation <= 0.15);

  return {
    symbols,
    matrix,
    averageCorrelation,
    pairs,
    highRiskPairs,
    hedgingPairs,
  };
}

/**
 * 核心公式：皮爾森相關係數
 */
function computePearson(x: number[], y: number[]): number {
  const len = Math.min(x.length, y.length);
  if (len < 3) return 0;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < len; i++) {
    sumX += x[i];
    sumY += y[i];
  }
  const meanX = sumX / len;
  const meanY = sumY / len;

  let numerator = 0;
  let denomX = 0;
  let denomY = 0;

  for (let i = 0; i < len; i++) {
    const diffX = x[i] - meanX;
    const diffY = y[i] - meanY;
    numerator += diffX * diffY;
    denomX += diffX * diffX;
    denomY += diffY * diffY;
  }

  const denominator = Math.sqrt(denomX * denomY);
  if (denominator === 0) return 0;

  const r = numerator / denominator;
  // 邊界防禦與小數點四捨五入
  const clamped = Math.max(-1, Math.min(1, r));
  return Math.round(clamped * 100) / 100;
}

export interface HealthParams {
  holdingsCount: number;
  maxWeight: number; // 最大單一持股權重 % (例如 32.5)
  top3Weight: number; // 前三大持股累計權重 % (例如 65.0)
  averageCorrelation: number; // 投組平均相關係數 (-1 ~ 1)
  sharpeRatio: number; // 夏普值
  maxDrawdown: number; // 最大回撤 (負數，如 -14.2)
  annualizedVolatility: number; // 年化波動度 (如 18.5)
  beta: number; // 貝他值 (如 0.95)
  stressResilienceRating?: 'A+' | 'A' | 'B' | 'C' | 'D';
}

/**
 * 計算投資組合健康度評分 (Portfolio Health Diagnostics Engine)
 */
export function calculatePortfolioHealthScore(params: HealthParams): PortfolioHealthScore {
  const {
    holdingsCount,
    maxWeight,
    top3Weight,
    averageCorrelation,
    sharpeRatio,
    maxDrawdown,
    annualizedVolatility,
    beta,
    stressResilienceRating = 'B',
  } = params;

  // 1. 分散度評分 (Diversification: 0 ~ 100)
  let divBase = 40;
  if (holdingsCount >= 10) divBase = 95;
  else if (holdingsCount >= 7) divBase = 90;
  else if (holdingsCount >= 5) divBase = 80;
  else if (holdingsCount >= 3) divBase = 65;
  else if (holdingsCount === 2) divBase = 50;
  else divBase = 30;

  // 單一持股過度集中懲罰
  let maxWeightPenalty = 0;
  if (maxWeight > 40) {
    maxWeightPenalty = (maxWeight - 40) * 1.5 + 12;
  } else if (maxWeight > 25) {
    maxWeightPenalty = (maxWeight - 25) * 0.8;
  }

  // 相關性加減分 (平均相關性低於 0.3 加分，高於 0.7 扣分)
  let corrAdjustment = 0;
  if (averageCorrelation < 0.3) {
    corrAdjustment = +10;
  } else if (averageCorrelation > 0.7) {
    corrAdjustment = -15;
  } else if (averageCorrelation > 0.5) {
    corrAdjustment = -5;
  }

  const diversificationScore = Math.max(
    10,
    Math.min(100, Math.round(divBase - maxWeightPenalty + corrAdjustment)),
  );

  // 2. 波動防禦評分 (Risk Control: 0 ~ 100)
  // MDD 評分
  const absDD = Math.abs(maxDrawdown);
  let mddScore = 50;
  if (absDD <= 10) mddScore = 95;
  else if (absDD <= 18) mddScore = 85;
  else if (absDD <= 25) mddScore = 75;
  else if (absDD <= 35) mddScore = 60;
  else mddScore = 40;

  // 波動度評分
  let volScore = 50;
  if (annualizedVolatility <= 14) volScore = 95;
  else if (annualizedVolatility <= 20) volScore = 85;
  else if (annualizedVolatility <= 28) volScore = 70;
  else if (annualizedVolatility <= 36) volScore = 55;
  else volScore = 40;

  const riskControlScore = Math.round(mddScore * 0.6 + volScore * 0.4);

  // 3. 報酬效率評分 (Efficiency: 0 ~ 100)
  let sharpeScore = 50;
  if (sharpeRatio >= 1.6) sharpeScore = 98;
  else if (sharpeRatio >= 1.2) sharpeScore = 90;
  else if (sharpeRatio >= 0.8) sharpeScore = 80;
  else if (sharpeRatio >= 0.4) sharpeScore = 68;
  else if (sharpeRatio >= 0) sharpeScore = 55;
  else sharpeScore = 35;

  let betaScore = 80;
  if (beta >= 0.7 && beta <= 1.2) betaScore = 92;
  else if (beta < 0.7) betaScore = 82;
  else if (beta <= 1.5) betaScore = 72;
  else betaScore = 55;

  const efficiencyScore = Math.round(sharpeScore * 0.7 + betaScore * 0.3);

  // 4. 壓力韌性與結構評分 (Resilience: 0 ~ 100)
  let resilienceBase = 70;
  if (stressResilienceRating === 'A+') resilienceBase = 96;
  else if (stressResilienceRating === 'A') resilienceBase = 88;
  else if (stressResilienceRating === 'B') resilienceBase = 76;
  else if (stressResilienceRating === 'C') resilienceBase = 62;
  else resilienceBase = 45;

  let top3Penalty = 0;
  if (top3Weight > 75) top3Penalty = 15;
  else if (top3Weight > 60) top3Penalty = 8;

  const resilienceScore = Math.max(
    10,
    Math.min(100, Math.round(resilienceBase - top3Penalty)),
  );

  // 總評分 (各權重 25%)
  const overallScore = Math.round(
    diversificationScore * 0.3 +
      riskControlScore * 0.25 +
      efficiencyScore * 0.25 +
      resilienceScore * 0.2,
  );

  let grade: PortfolioHealthScore['grade'] = 'B';
  let gradeTitle = '整體穩健';

  if (overallScore >= 90) {
    grade = 'S';
    gradeTitle = '分散良好，波動受控';
  } else if (overallScore >= 80) {
    grade = 'A';
    gradeTitle = '整體良好';
  } else if (overallScore >= 70) {
    grade = 'B';
    gradeTitle = '整體穩健';
  } else if (overallScore >= 60) {
    grade = 'C';
    gradeTitle = '尚可，有幾個弱點';
  } else {
    grade = 'D';
    gradeTitle = '過度集中，容易大起大落';
  }

  // 優勢與警示生成
  const strengths: string[] = [];
  const warnings: string[] = [];
  const recommendations: string[] = [];

  // 分析 strengths
  if (diversificationScore >= 80) {
    strengths.push('持股夠分散，單一公司出事的影響有限。');
  }
  if (averageCorrelation < 0.35 && averageCorrelation !== 0) {
    strengths.push(
      `持股之間的平均相關係數只有 ${averageCorrelation}，不容易一起下跌。`,
    );
  }
  if (sharpeRatio >= 1.0) {
    strengths.push(
      `夏普值 ${sharpeRatio}，承受的波動有換到相應的報酬。`,
    );
  }
  if (absDD <= 18) {
    strengths.push(
      `這段期間從高點最多只跌 ${absDD}%。`,
    );
  }
  if (strengths.length === 0) {
    strengths.push('目前沒有特別突出的項目。');
  }

  // 分析 warnings
  if (maxWeight > 25) {
    warnings.push(
      `最大的一檔占 ${maxWeight}%，它大跌時整體資產會明顯受影響。`,
    );
  }
  if (top3Weight > 65) {
    warnings.push(
      `前三大持股合計占 ${top3Weight}%。`,
    );
  }
  if (averageCorrelation >= 0.65) {
    warnings.push(
      `持股之間的平均相關係數是 ${averageCorrelation}，大多會同漲同跌。`,
    );
  }
  if (absDD > 30) {
    warnings.push(
      `這段期間曾從高點下跌 ${absDD}%。`,
    );
  }
  if (sharpeRatio < 0.5 && sharpeRatio !== 0) {
    warnings.push(
      `夏普值只有 ${sharpeRatio}，承受的波動沒有換到相應的報酬。`,
    );
  }

  // 分析 recommendations
  if (maxWeight > 25) {
    recommendations.push(
      '新資金先買其他標的，讓最大持股的比重慢慢下降。',
    );
  }
  if (averageCorrelation >= 0.65) {
    recommendations.push(
      '加入不同市場或不同類型的資產，例如債券 ETF。',
    );
  }
  if (holdingsCount < 4) {
    recommendations.push(
      '持股檔數偏少，可以用市值型 ETF 一次分散。',
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      '維持現在的做法，每半年檢查一次比重即可。',
    );
  }

  return {
    overallScore,
    grade,
    gradeTitle,
    pillars: {
      diversification: diversificationScore,
      riskControl: riskControlScore,
      efficiency: efficiencyScore,
      resilience: resilienceScore,
    },
    strengths,
    warnings,
    recommendations,
  };
}
