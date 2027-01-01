import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { MetricStrip } from '@/components/ui/MetricStrip';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { WhenVisible } from '@/components/ui/WhenVisible';
import { useStockStore } from '@/store/useStockStore';
import { usePortfolioBundles } from '@/lib/hooks/usePortfolioBundles';
import { usePortfolioValuation } from '@/lib/hooks/usePortfolioValuation';
import { calculateBeta, calculateRiskMetrics } from '@/lib/riskAnalytics';
import { HISTORICAL_SCENARIOS, evaluateStressScenario } from '@/lib/stressTesting';
import {
  calculateCorrelationMatrix,
  calculatePortfolioHealthScore,
  type CorrelationMatrixResult,
  type PortfolioHealthScore,
} from '@/lib/correlationAnalytics';
import { ActualReturnCard } from '@/components/analytics/ActualReturnCard';
import { EtfExposureCard } from '@/components/analytics/EtfExposureCard';
import { StressTestCard } from '@/components/analytics/StressTestCard';
import { ComparisonChart } from '@/components/charts/ComparisonChart';
import { UnderwaterChart } from '@/components/charts/UnderwaterChart';
import { CorrelationHeatmap } from '@/components/charts/CorrelationHeatmap';
import { HealthDiagnosticsCard } from '@/components/analytics/HealthDiagnosticsCard';
import { isTaiwanSymbol } from '@/lib/fx';
import { changeColor, formatPercent } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { Candle } from '@/types/stock';

const BENCHMARK_OPTIONS = [
  { symbol: '^GSPC', label: 'S&P 500' },
  { symbol: '0050.TW', label: '元大台灣 50' },
  { symbol: '^IXIC', label: '那斯達克' },
  { symbol: '^TWII', label: '台灣加權指數' },
];

/** 壓力測試的 Beta 要對照持股自己的市場，不受上方比較基準影響 */
const US_MARKET = '^GSPC';
const TW_MARKET = '^TWII';

export function Analytics() {
  const holdings = useStockStore((s) => s.holdings);
  const [selectedBenchmark, setSelectedBenchmark] = useState('^GSPC');
  const [timeRange, setTimeRange] = useState<'3M' | '6M' | '1Y' | 'ALL'>('1Y');

  const symbols = useMemo(() => holdings.map((h) => h.symbol), [holdings]);
  const allSymbolsToFetch = useMemo(
    () =>
      symbols.length === 0
        ? []
        : Array.from(new Set([...symbols, selectedBenchmark, US_MARKET, TW_MARKET])),
    [symbols, selectedBenchmark],
  );

  const { bundles, isLoading, isRefetching, refetch } = usePortfolioBundles(allSymbolsToFetch);
  const { valuation } = usePortfolioValuation();
  const base = valuation.base;

  // 計算權重與量化指標
  const { metrics, holdingWeights, benchmarkLabel, filteredCandleMap } = useMemo(() => {
    const defaultLabel =
      BENCHMARK_OPTIONS.find((b) => b.symbol === selectedBenchmark)?.label ||
      selectedBenchmark;

    if (valuation.holdings.length === 0) {
      return {
        metrics: null,
        holdingWeights: [] as { symbol: string; name: string; weight: number; marketValue: number }[],
        benchmarkLabel: defaultLabel,
        filteredCandleMap: new Map<string, Candle[]>(),
      };
    }

    // 權重用換算成同一幣別後的市值，台美股才能放在一起比
    const weights = new Map(valuation.holdings.map((h) => [h.symbol, h.weight / 100]));
    const holdingWeightsArr = valuation.holdings.map((h) => ({
      symbol: h.symbol,
      name: h.name,
      weight: Math.round(h.weight * 10) / 10,
      marketValue: h.valueBase,
    }));

    // 準備 Candle Map
    const candleMap = new Map<string, Candle[]>();
    for (const sym of symbols) {
      if (bundles[sym]?.candles) {
        candleMap.set(sym, bundles[sym].candles);
      }
    }

    const benchCandles = bundles[selectedBenchmark]?.candles || [];

    // 依據時間區間過濾
    const now = new Date();
    const cutoff = new Date();
    if (timeRange === '3M') cutoff.setMonth(now.getMonth() - 3);
    else if (timeRange === '6M') cutoff.setMonth(now.getMonth() - 6);
    else if (timeRange === '1Y') cutoff.setFullYear(now.getFullYear() - 1);
    else cutoff.setFullYear(2000);

    const cutoffISO = cutoff.toISOString().slice(0, 10);

    const filteredCandleMap = new Map<string, Candle[]>();
    for (const [sym, cList] of candleMap.entries()) {
      filteredCandleMap.set(
        sym,
        cList.filter((c: Candle) => c.time >= cutoffISO),
      );
    }
    const filteredBenchCandles = benchCandles.filter(
      (c: Candle) => c.time >= cutoffISO,
    );

    const res = calculateRiskMetrics(
      weights,
      filteredCandleMap,
      filteredBenchCandles,
    );

    return {
      metrics: res,
      holdingWeights: holdingWeightsArr,
      benchmarkLabel: defaultLabel,
      filteredCandleMap,
    };
  }, [bundles, valuation.holdings, symbols, selectedBenchmark, timeRange]);

  // 超額報酬 = 投組報酬 − 基準報酬
  const lastPoint = metrics?.timeSeries[metrics.timeSeries.length - 1];
  const alpha = lastPoint ? lastPoint.portfolio - lastPoint.benchmark : 0;

  const largest = holdingWeights[0];

  // 個股對自己所屬市場的 Beta（近兩年日報酬）
  const betas = useMemo(() => {
    const map = new Map<string, number | undefined>();
    for (const symbol of symbols) {
      const market = bundles[isTaiwanSymbol(symbol) ? TW_MARKET : US_MARKET]?.candles;
      const own = bundles[symbol]?.candles;
      map.set(symbol, own && market ? calculateBeta(own, market) : undefined);
    }
    return map;
  }, [symbols, bundles]);

  const riskHoldings = useMemo(
    () => holdingWeights.map((h) => ({ ...h, beta: betas.get(h.symbol) })),
    [holdingWeights, betas],
  );
  // 健檢固定用 2008 年的情境評分，不隨下方選單改變
  const stressTestResult = useMemo(
    () =>
      riskHoldings.length > 0
        ? evaluateStressScenario(HISTORICAL_SCENARIOS[0], riskHoldings)
        : null,
    [riskHoldings],
  );

  // 資產相關係數矩陣
  const correlationResult: CorrelationMatrixResult = useMemo(() => {
    if (!filteredCandleMap || symbols.length === 0) {
      return {
        symbols: [],
        matrix: [],
        averageCorrelation: 0,
        pairs: [],
        highRiskPairs: [],
        hedgingPairs: [],
      };
    }
    return calculateCorrelationMatrix(symbols, filteredCandleMap);
  }, [symbols, filteredCandleMap]);

  // 投資組合體質健康評分
  const healthScore: PortfolioHealthScore | null = useMemo(() => {
    if (!metrics || holdingWeights.length === 0) return null;
    const maxWeight = holdingWeights[0]?.weight ?? 0;
    const top3Weight = holdingWeights
      .slice(0, 3)
      .reduce((sum, h) => sum + h.weight, 0);

    return calculatePortfolioHealthScore({
      holdingsCount: holdingWeights.length,
      maxWeight,
      top3Weight,
      averageCorrelation: correlationResult.averageCorrelation,
      sharpeRatio: metrics.sharpeRatio,
      maxDrawdown: metrics.maxDrawdown,
      annualizedVolatility: metrics.annualizedVolatility,
      beta: metrics.beta,
      stressResilienceRating: stressTestResult?.resilienceRating,
    });
  }, [metrics, holdingWeights, correlationResult, stressTestResult]);

  if (holdings.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="績效與風險" hint="報酬率、夏普值、最大回撤，以及和大盤的比較。" />
        <EmptyState
          title="有持股之後才能分析"
          actions={
            <Link to="/transactions" className="btn btn-primary">
              新增交易
            </Link>
          }
        >
          記下買進紀錄後，這裡會用歷史股價計算波動、回撤、相關性與壓力測試。
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="績效與風險"
        hint="先看你實際賺了多少，再看目前這個組合的波動與風險。"
      >
        <select
          value={selectedBenchmark}
          onChange={(e) => setSelectedBenchmark(e.target.value)}
          aria-label="比較基準"
          className="input w-auto py-2 text-xs font-semibold"
        >
          {BENCHMARK_OPTIONS.map((opt) => (
            <option key={opt.symbol} value={opt.symbol}>
              {opt.label}
            </option>
          ))}
        </select>
        <div className="segment" role="group" aria-label="期間">
          {(
            [
              ['3M', '3 個月'],
              ['6M', '6 個月'],
              ['1Y', '1 年'],
              ['ALL', '2 年'],
            ] as const
          ).map(([r, label]) => (
            <button
              type="button"
              key={r}
              onClick={() => setTimeRange(r)}
              aria-pressed={timeRange === r}
              className={cn('segment-item', timeRange === r && 'segment-item-on')}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isLoading || isRefetching}
          className="btn-icon"
          aria-label="重新整理行情"
        >
          <RefreshCw className={cn('h-4 w-4', isRefetching && 'animate-spin')} />
        </button>
      </PageHeader>

      <ActualReturnCard
        base={base}
        benchmark={selectedBenchmark}
        benchmarkLabel={benchmarkLabel}
      />

      <div className="pt-2">
        <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">目前組合的風險</h2>
        <p className="page-hint">假設過去一直維持現在的持股比例，會有的表現</p>
      </div>

      {largest && largest.weight > 25 && (
        <p className="rounded-xl bg-amber-100/70 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
          <strong>{largest.symbol}</strong> 佔投組 {largest.weight}%
          ，單一持股超過 25% 時，整體損益會明顯受它影響。
        </p>
      )}

      <MetricStrip
        items={[
          {
            label: '期間報酬',
            value: metrics ? formatPercent(metrics.cumulativeReturn) : '—',
            tone: changeColor(metrics?.cumulativeReturn ?? 0),
            hint: metrics ? `贏大盤 ${formatPercent(alpha)}`.replace('贏大盤 -', '輸大盤 ') : undefined,
          },
          {
            label: '最大回撤',
            value: metrics ? `${metrics.maxDrawdown.toFixed(2)}%` : '—',
            tone: 'text-down',
            hint: '從高點到低點的最大跌幅',
          },
          {
            label: '年化波動',
            value: metrics ? `${metrics.annualizedVolatility.toFixed(2)}%` : '—',
            hint: '數字越大，漲跌越劇烈',
          },
          {
            label: '夏普值',
            value: metrics ? metrics.sharpeRatio.toFixed(2) : '—',
            hint: '每承受一分波動換到的報酬',
          },
          {
            label: '索提諾比率',
            value: metrics ? metrics.sortinoRatio.toFixed(2) : '—',
            hint: '只計算下跌的波動',
          },
          {
            label: 'Beta',
            value: metrics ? metrics.beta.toFixed(2) : '—',
            hint: `大盤動 1%，投組約動 ${metrics ? metrics.beta.toFixed(2) : '—'}%`,
          },
        ]}
      />

      {/* 投組體質健康健檢診斷卡片 */}
      {healthScore ? (
        <HealthDiagnosticsCard health={healthScore} />
      ) : (
        isLoading && <Skeleton className="h-[40rem] w-full rounded-2xl lg:h-[27rem]" />
      )}

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="section-title">和大盤比較</h2>
            <p className="section-hint">兩條線都從期初的 0% 出發</p>
          </div>
        </div>
        <div className="card-body">
          {metrics && metrics.timeSeries.length > 0 ? (
            <WhenVisible height={368}>
              <ComparisonChart
                data={metrics.timeSeries}
                benchmarkLabel={benchmarkLabel}
                height={340}
              />
            </WhenVisible>
          ) : (
            <Skeleton className="h-[368px] w-full rounded-xl" />
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="section-title">離高點多遠</h2>
            <p className="section-hint">回到 0% 代表創新高</p>
          </div>
        </div>
        <div className="card-body">
          {metrics && metrics.timeSeries.length > 0 ? (
            <WhenVisible height={180}>
              <UnderwaterChart data={metrics.timeSeries} height={180} />
            </WhenVisible>
          ) : (
            <Skeleton className="h-[180px] w-full rounded-xl" />
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="section-title">持股的連動程度</h2>
            <p className="section-hint">
              +1 代表完全同漲同跌，0 代表沒有關係；只比較雙方都有開盤的日子
            </p>
          </div>
        </div>
        <div className="p-4 sm:p-6">
          <CorrelationHeatmap data={correlationResult} />
        </div>
      </section>

      <StressTestCard holdings={riskHoldings} base={base} />
      <EtfExposureCard holdings={holdingWeights} />
    </div>
  );
}
