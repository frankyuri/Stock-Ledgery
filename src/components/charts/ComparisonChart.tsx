import { useEffect, useRef } from 'react';
import {
  createChart,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { baseChartOptions, chartPalette } from '@/lib/chartTheme';
import { useTheme } from '@/lib/theme';
import type { ReturnPoint } from '@/lib/riskAnalytics';

interface Props {
  data: ReturnPoint[];
  benchmarkLabel?: string;
  height?: number;
}

export function ComparisonChart({
  data,
  benchmarkLabel = 'S&P 500',
  height = 320,
}: Props) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const portSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const benchSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const c = chartPalette(isDark);
    const chart = createChart(el, {
      height,
      autoSize: true,
      ...baseChartOptions(isDark),
    });

    const portSeries = chart.addLineSeries({
      color: c.primary,
      lineWidth: 2,
      priceFormat: {
        type: 'custom',
        formatter: (val: number) => `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`,
      },
    });

    const benchSeries = chart.addLineSeries({
      color: c.reference,
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceFormat: {
        type: 'custom',
        formatter: (val: number) => `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`,
      },
    });

    chartRef.current = chart;
    portSeriesRef.current = portSeries;
    benchSeriesRef.current = benchSeries;

    return () => {
      chart.remove();
      chartRef.current = null;
      portSeriesRef.current = null;
      benchSeriesRef.current = null;
    };
  }, [height, isDark]);

  useEffect(() => {
    if (!portSeriesRef.current || !benchSeriesRef.current || data.length === 0)
      return;

    const portData = data.map((d) => ({
      time: d.time as unknown as UTCTimestamp,
      value: d.portfolio,
    }));

    const benchData = data.map((d) => ({
      time: d.time as unknown as UTCTimestamp,
      value: d.benchmark,
    }));

    portSeriesRef.current.setData(portData);
    benchSeriesRef.current.setData(benchData);
    chartRef.current?.timeScale().fitContent();
  }, [data, height, isDark]);

  return (
    <div className="relative w-full">
      <div className="mb-2 flex items-center justify-end gap-4 text-xs font-medium">
        <div className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-[#1a45cc] dark:bg-[#7c9bff]" />
          <span className="text-slate-800 dark:text-zinc-200">我的投組</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-b-2 border-dashed border-[#6b7892] dark:border-[#8b98b4]" />
          <span className="text-slate-600 dark:text-zinc-400">{benchmarkLabel}</span>
        </div>
      </div>
      <div ref={containerRef} style={{ height }} className="w-full" />
    </div>
  );
}
