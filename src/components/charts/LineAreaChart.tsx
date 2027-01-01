import { useEffect, useRef } from 'react';
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { baseChartOptions, chartPalette } from '@/lib/chartTheme';
import { formatLarge } from '@/lib/format';
import { useTheme } from '@/lib/theme';

export interface LinePoint {
  time: string;
  value: number;
}

interface Props {
  data: LinePoint[];
  height?: number;
}

export function LineAreaChart({ data, height = 280 }: Props) {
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
      lineColor: c.primary,
      topColor: c.primaryFill,
      bottomColor: c.primaryFade,
      lineWidth: 2,
      priceFormat: { type: 'custom', formatter: (v: number) => formatLarge(v) },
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
    if (!seriesRef.current) return;
    seriesRef.current.setData(
      data.map((d) => ({ time: d.time as unknown as UTCTimestamp, value: d.value })),
    );
    chartRef.current?.timeScale().fitContent();
  }, [data, height, isDark]);

  return <div ref={containerRef} style={{ height }} className="w-full" />;
}
