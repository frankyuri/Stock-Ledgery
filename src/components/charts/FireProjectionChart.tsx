import { useEffect, useRef, useState } from 'react';
import {
  createChart,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type SeriesMarker,
  type UTCTimestamp,
} from 'lightweight-charts';
import { baseChartOptions, chartPalette } from '@/lib/chartTheme';
import { useTheme } from '@/lib/theme';
import { useCurrency } from '@/lib/hooks/useCurrency';
import type { ProjectionPoint } from '@/lib/fireAnalytics';

interface Props {
  data: ProjectionPoint[];
  height?: number;
}

export function FireProjectionChart({ data, height = 340 }: Props) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const { baseCurrency, convertToBase, formatMoney } = useCurrency();

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const wealthSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const contSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const targetSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  const [hoveredPoint, setHoveredPoint] = useState<ProjectionPoint | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const c = chartPalette(isDark);
    const chart = createChart(el, {
      height,
      autoSize: true,
      ...baseChartOptions(isDark),
    });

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

    // 1. 預估累積總資產 (Area)
    const wealthSeries = chart.addAreaSeries({
      topColor: c.primaryFill,
      bottomColor: c.primaryFade,
      lineColor: c.primary,
      lineWidth: 2,
      priceFormat: {
        type: 'custom',
        formatter: formatCurrencyShort,
      },
    });

    // 2. 累計投入本金 (Line)
    const contSeries = chart.addLineSeries({
      color: c.reference,
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceFormat: {
        type: 'custom',
        formatter: formatCurrencyShort,
      },
    });

    // 3. FIRE 目標門檻基準線 (Line)
    const targetSeries = chart.addLineSeries({
      color: c.goal,
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      priceFormat: {
        type: 'custom',
        formatter: formatCurrencyShort,
      },
    });

    chartRef.current = chart;
    wealthSeriesRef.current = wealthSeries;
    contSeriesRef.current = contSeries;
    targetSeriesRef.current = targetSeries;

    // Crosshair move listener
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !data || data.length === 0) {
        setHoveredPoint(null);
        return;
      }
      const timeStr = typeof param.time === 'string' ? param.time : '';
      const year = parseInt(timeStr.slice(0, 4), 10);
      const found = data.find((d) => d.year === year);
      setHoveredPoint(found || null);
    });

    return () => {
      chart.remove();
      chartRef.current = null;
      wealthSeriesRef.current = null;
      contSeriesRef.current = null;
      targetSeriesRef.current = null;
    };
  }, [height, isDark, baseCurrency, convertToBase, data]);

  useEffect(() => {
    if (
      !wealthSeriesRef.current ||
      !contSeriesRef.current ||
      !targetSeriesRef.current ||
      data.length === 0
    ) {
      return;
    }

    const wealthPoints = data.map((d) => ({
      time: `${d.year}-01-01` as unknown as UTCTimestamp,
      value: d.netWorth,
    }));

    const contPoints = data.map((d) => ({
      time: `${d.year}-01-01` as unknown as UTCTimestamp,
      value: d.totalContributed,
    }));

    const targetPoints = data.map((d) => ({
      time: `${d.year}-01-01` as unknown as UTCTimestamp,
      value: d.standardTarget,
    }));

    wealthSeriesRef.current.setData(wealthPoints);
    contSeriesRef.current.setData(contPoints);
    targetSeriesRef.current.setData(targetPoints);

    // 標記達標點 (Crossover Marker)
    const firstReached = data.find((d) => d.isStandardReached);
    if (firstReached) {
      const markers: SeriesMarker<UTCTimestamp>[] = [
        {
          time: `${firstReached.year}-01-01` as unknown as UTCTimestamp,
          position: 'aboveBar',
          color: chartPalette(isDark).goal,
          shape: 'arrowDown',
          text: `${firstReached.year} 達成`,
        },
      ];
      wealthSeriesRef.current.setMarkers(markers);
    } else {
      wealthSeriesRef.current.setMarkers([]);
    }

    // 兩端各留半個年份標籤的寬度，避免「2027年」被切掉
    const width = containerRef.current?.clientWidth || 600;
    const pad = Math.max(0.5, (28 * data.length) / width);
    chartRef.current
      ?.timeScale()
      .setVisibleLogicalRange({ from: -pad, to: data.length - 1 + pad });
  }, [data, height, isDark, baseCurrency, convertToBase]);

  const activeDisplay = hoveredPoint || data[data.length - 1] || null;

  return (
    <div className="relative w-full space-y-3">
      <div className="space-y-2 text-xs">
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600 dark:text-zinc-300">
          <li className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-[#1a45cc] dark:bg-[#7c9bff]" aria-hidden />
            預估總資產
          </li>
          <li className="flex items-center gap-1.5">
            <span
              className="w-4 border-b-2 border-dashed border-[#6b7892] dark:border-[#8b98b4]"
              aria-hidden
            />
            累計投入本金
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-[#e0762f] dark:bg-[#d97a3a]" aria-hidden />
            目標金額
          </li>
        </ul>
        {activeDisplay && (
          <dl className="num flex flex-wrap gap-x-4 gap-y-1 text-slate-500 dark:text-zinc-400 [&_dd]:font-semibold [&_dd]:text-slate-900 dark:[&_dd]:text-zinc-100 [&_div]:flex [&_div]:gap-1.5 [&_div]:whitespace-nowrap">
            <div>
              <dt>{activeDisplay.year} 年</dt>
              {activeDisplay.age ? <dd>{activeDisplay.age} 歲</dd> : null}
            </div>
            <div>
              <dt>總資產</dt>
              <dd>{formatMoney(activeDisplay.netWorth, 'TWD')}</dd>
            </div>
            <div>
              <dt>本金</dt>
              <dd>{formatMoney(activeDisplay.totalContributed, 'TWD')}</dd>
            </div>
            <div>
              <dt>每年可提領</dt>
              <dd>{formatMoney(activeDisplay.annualSafeWithdrawal, 'TWD')}</dd>
            </div>
          </dl>
        )}
      </div>

      <div ref={containerRef} style={{ height }} className="w-full" />
    </div>
  );
}
