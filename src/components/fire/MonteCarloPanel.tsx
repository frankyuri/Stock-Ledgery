import { useState, useMemo, useEffect, useRef } from 'react';
import {
  createChart,
  LineStyle,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  runMonteCarloSimulation,
  type WithdrawalStrategy,
  type MonteCarloSimulationResult,
} from '@/lib/monteCarlo';
import { useTheme } from '@/lib/theme';
import { baseChartOptions, chartPalette } from '@/lib/chartTheme';
import { useCurrency } from '@/lib/hooks/useCurrency';
import { cn } from '@/lib/cn';

interface MonteCarloPanelProps {
  currentNetWorth: number;
  annualExpense: number;
  annualInvestment: number;
  expectedAnnualReturn: number;
  inflationRate: number;
}

export function MonteCarloPanel({
  currentNetWorth,
  annualExpense,
  annualInvestment,
  expectedAnnualReturn,
  inflationRate,
}: MonteCarloPanelProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const { baseCurrency, convertToBase, formatMoney } = useCurrency();

  const [strategy, setStrategy] = useState<WithdrawalStrategy>('FIXED_INFLATION_ADJUSTED');
  const [volatility, setVolatility] = useState<number>(0.16); // 16% 年化波動度
  const [simCount, setSimCount] = useState<number>(2000);
  const [years, setYears] = useState<number>(30);
  const [retirementOffset, setRetirementOffset] = useState<number>(0); // 0 代表立即退休提領

  // 執行蒙地卡羅運算
  const result: MonteCarloSimulationResult = useMemo(() => {
    return runMonteCarloSimulation({
      initialNetWorth: currentNetWorth,
      annualExpense,
      annualInvestment,
      expectedReturn: expectedAnnualReturn / 100,
      volatility,
      inflationRate: inflationRate / 100,
      years,
      numSimulations: simCount,
      withdrawalStrategy: strategy,
      retirementYearOffset: retirementOffset,
      seed: 42, // 保證同一參數下圖表渲染不閃爍
    });
  }, [
    currentNetWorth,
    annualExpense,
    annualInvestment,
    expectedAnnualReturn,
    volatility,
    inflationRate,
    years,
    simCount,
    strategy,
    retirementOffset,
  ]);

  // Lightweight Charts 容器
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || result.fanChart.length === 0) return;

    const c = chartPalette(isDark);
    const chart = createChart(el, {
      height: 320,
      autoSize: true,
      ...baseChartOptions(isDark),
    });
    chartRef.current = chart;

    const currentYear = new Date().getFullYear();

    const formatCurrencyShort = (val: number) => {
      const converted = convertToBase(val, 'TWD');
      if (baseCurrency === 'USD') {
        if (converted >= 1_000_000) return `$${(converted / 1_000_000).toFixed(1)}M`;
        if (converted >= 1_000) return `$${(converted / 1_000).toFixed(0)}k`;
        return `$${converted.toFixed(0)}`;
      }
      if (converted >= 100_000_000) return `${(converted / 100_000_000).toFixed(1)}億`;
      if (converted >= 10_000) return `${(converted / 10_000).toFixed(0)}萬`;
      return converted.toFixed(0);
    };

    const makeData = (selector: (p: (typeof result.fanChart)[0]) => number) => {
      return result.fanChart.map((p) => {
        const time = (Math.floor(
          new Date(currentYear + p.year, 0, 1).getTime() / 1000,
        ) as unknown) as UTCTimestamp;
        return { time, value: selector(p) };
      });
    };

    // P90
    const sP90 = chart.addLineSeries({
      color: c.reference,
      lineWidth: 2,
      title: '前 10%',
      priceFormat: { type: 'custom', formatter: formatCurrencyShort },
    });
    sP90.setData(makeData((p) => p.p90));

    // P75
    const sP75 = chart.addLineSeries({
      color: c.primary,
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      title: '前 25%',
      priceFormat: { type: 'custom', formatter: formatCurrencyShort },
    });
    sP75.setData(makeData((p) => p.p75));

    // P50（中位數，粗線）
    const sP50 = chart.addLineSeries({
      color: c.primary,
      lineWidth: 3,
      title: '中位數',
      priceFormat: { type: 'custom', formatter: formatCurrencyShort },
    });
    sP50.setData(makeData((p) => p.p50));

    // P25
    const sP25 = chart.addLineSeries({
      color: c.primary,
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      title: '後 25%',
      priceFormat: { type: 'custom', formatter: formatCurrencyShort },
    });
    sP25.setData(makeData((p) => p.p25));

    // P10
    const sP10 = chart.addLineSeries({
      color: c.down,
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      title: '後 10%',
      priceFormat: { type: 'custom', formatter: formatCurrencyShort },
    });
    sP10.setData(makeData((p) => p.p10));

    chart.timeScale().fitContent();

    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, [result, isDark, baseCurrency, convertToBase]);

  const tone =
    result.successRate >= 90
      ? 'text-up'
      : result.successRate >= 75
        ? 'text-amber-700 dark:text-amber-300'
        : 'text-down';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div>
          <p className="text-sm text-slate-500 dark:text-zinc-400">{years} 年內資產沒用完的機率</p>
          <p className={cn('num mt-1 font-num text-4xl font-semibold', tone)}>
            {result.successRate.toFixed(1)}%
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          {(
            [
              ['市場很差時', result.worstEndingNetWorth],
              ['一般情況', result.medianEndingNetWorth],
              ['市場很好時', result.bestEndingNetWorth],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-slate-500 dark:text-zinc-400">{label}</dt>
              <dd
                className={cn(
                  'num mt-0.5 font-num text-base font-bold',
                  value > 0 ? 'text-slate-900 dark:text-zinc-100' : 'text-down',
                )}
              >
                {formatMoney(value, 'TWD')}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div>
        <div ref={containerRef} className="h-[320px] w-full" />
        <p className="mt-2 text-xs text-slate-500 dark:text-zinc-400">
          粗線是中位數，虛線是最差與最好的 10%，共模擬 {result.totalRuns.toLocaleString()} 次。
        </p>
      </div>

      <p className="text-sm leading-relaxed text-slate-600 dark:text-zinc-300">
        {result.recommendationNote}
        {strategy === 'GUYTON_KLINGER' && ' 這個方式會在資產大幅縮水時，把提領金額凍結或調降 10%。'}
      </p>

      <div className="border-t border-slate-100 pt-5 dark:border-zinc-800">
        <label className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold text-slate-700 dark:text-zinc-200">提領方式</span>
          <select
            value={strategy}
            onChange={(e) => setStrategy(e.target.value as WithdrawalStrategy)}
            className="input w-auto py-2 text-sm"
          >
            <option value="FIXED_INFLATION_ADJUSTED">固定金額，隨通膨調整</option>
            <option value="GUYTON_KLINGER">依市場狀況增減</option>
            <option value="PERCENTAGE_OF_PORTFOLIO">每年提領固定比例</option>
          </select>
        </label>
        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
          <Slider
            label="每年波動"
            display={`${(volatility * 100).toFixed(0)}%`}
            hint="大盤約 15–18%，科技股約 22–28%"
            min={0.08}
            max={0.3}
            step={0.01}
            value={volatility}
            onChange={setVolatility}
          />
          <Slider
            label="模擬年數"
            display={`${years} 年`}
            min={10}
            max={40}
            step={5}
            value={years}
            onChange={setYears}
          />
          <Slider
            label="幾年後開始提領"
            display={retirementOffset === 0 ? '現在' : `${retirementOffset} 年後`}
            hint={`開始提領前，每月投入 ${formatMoney(annualInvestment / 12, 'TWD')}`}
            min={0}
            max={15}
            step={1}
            value={retirementOffset}
            onChange={setRetirementOffset}
          />
          <Slider
            label="模擬次數"
            display={`${simCount.toLocaleString()} 次`}
            hint="次數越多結果越穩定"
            min={500}
            max={5000}
            step={500}
            value={simCount}
            onChange={setSimCount}
          />
        </div>
      </div>
    </div>
  );
}

function Slider({
  label,
  display,
  hint,
  onChange,
  ...range
}: {
  label: string;
  display: string;
  hint?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="flex items-baseline justify-between gap-3">
        <span className="font-semibold text-slate-700 dark:text-zinc-200">{label}</span>
        <span className="num font-num font-semibold text-slate-900 dark:text-zinc-100">
          {display}
        </span>
      </span>
      <input
        type="range"
        {...range}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-2 w-full cursor-pointer accent-brand"
      />
      {hint && <span className="text-xs text-slate-500 dark:text-zinc-400">{hint}</span>}
    </label>
  );
}
