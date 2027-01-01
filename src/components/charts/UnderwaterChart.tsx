import { useEffect, useRef } from 'react';
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { baseChartOptions, chartPalette } from '@/lib/chartTheme';
import { useTheme } from '@/lib/theme';
import type { ReturnPoint } from '@/lib/riskAnalytics';

interface Props {
  data: ReturnPoint[];
  height?: number;
}

export function UnderwaterChart({ data, height = 180 }: Props) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const c = chartPalette(isDark);
    const chart = createChart(el, {
      height,
      autoSize: true,
      ...baseChartOptions(isDark),
    });

    const series = chart.addAreaSeries({
      lineColor: c.down,
      topColor: 'transparent',
      bottomColor: c.downFill,
      lineWidth: 2,
      priceFormat: {
        type: 'custom',
        formatter: (val: number) => `${val.toFixed(2)}%`,
      },
    });

    chartRef.current = chart;
    seriesRef.current = series;

    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [height, isDark]);

  useEffect(() => {
    if (!seriesRef.current || data.length === 0) return;

    seriesRef.current.setData(
      data.map((d) => ({
        time: d.time as unknown as UTCTimestamp,
        value: d.drawdown,
      })),
    );
    chartRef.current?.timeScale().fitContent();
  }, [data, height, isDark]);

  return <div ref={containerRef} style={{ height }} className="w-full" />;
}
