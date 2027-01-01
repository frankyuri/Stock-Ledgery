import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type CreatePriceLineOptions,
  type IPriceLine,
  type ISeriesApi,
  type Logical,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  CandlestickChart,
  LineChart as LineChartIcon,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type { Candle, Quote, Resolution } from '@/types/stock';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/cn';
import { changeColor, formatLarge, formatNumber, formatPercent } from '@/lib/format';
import { ResolutionSegment } from '@/components/ui/ResolutionSegment';

export interface ChartMarker {
  time: string;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  color: string;
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  text?: string;
}

export interface StockChartProps {
  data: Candle[];
  symbol?: string;
  name?: string;
  quote?: Quote | null;
  height?: number;
  /** 目前 K 線 resolution，影響 range 按鈕的「1M / 3M…」對應幾根 */
  resolution?: Resolution;
  onResolutionChange?: (r: Resolution) => void;
  /** 52 週高，會以虛線標示於 Y 軸上 */
  fiftyTwoWeekHigh?: number;
  /** 52 週低，會以虛線標示於 Y 軸上 */
  fiftyTwoWeekLow?: number;
  /** 交易點 / 股息 / 拆股事件標記 */
  markers?: ChartMarker[];
  /** 自選清單（全螢幕快速切換用） */
  watchlist?: string[];
  /** 切換標的 callback（全螢幕快速切換用） */
  onSelectSymbol?: (sym: string) => void;
}

/** 不同 resolution 下「N 個月」對應幾根 K 棒 */
const BARS_PER_MONTH: Record<Resolution, number> = {
  '1D': 22,
  '1W': 4,
  '1M': 1,
};

const MA_OPTIONS = [
  { key: 'ma5', period: 5, color: '#e0762f', label: 'MA5' },
  { key: 'ma20', period: 20, color: '#0e9c8c', label: 'MA20' },
  { key: 'ma60', period: 60, color: '#8a5bd6', label: 'MA60' },
] as const;

/** iPad 的 Safari 只有加前綴的全螢幕方法 */
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
type WebkitDocument = Document & {
  webkitFullscreenElement?: Element;
  webkitExitFullscreen?: () => Promise<void>;
};

const BB_COLOR = '#6b7892';

type MaKey = (typeof MA_OPTIONS)[number]['key'];

interface HoverInfo {
  candle: Candle;
  ma: Partial<Record<MaKey, number>>;
  bbUpper?: number;
  bbLower?: number;
  rsi?: number;
}

const TIME_RANGES = [
  { label: '1 月', months: 1 },
  { label: '3 月', months: 3 },
  { label: '6 月', months: 6 },
  { label: '1 年', months: 12 },
  { label: '3 年', months: 36 },
  { label: '全部', months: 'all' as const },
] as const;

export function StockChart({
  data,
  symbol,
  name,
  quote,
  height = 460,
  resolution = '1D',
  onResolutionChange,
  fiftyTwoWeekHigh,
  fiftyTwoWeekLow,
  markers,
  watchlist,
  onSelectSymbol,
}: StockChartProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const barsPerMonth = BARS_PER_MONTH[resolution];
  const wrapperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const areaRef = useRef<ISeriesApi<'Area'> | null>(null);
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const maSeriesRef = useRef<Record<MaKey, ISeriesApi<'Line'> | null>>({
    ma5: null,
    ma20: null,
    ma60: null,
  });
  const bbUpperSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  const priceLinesRef = useRef<{ series: ISeriesApi<'Candlestick' | 'Area'>; line: IPriceLine }[]>([]);
  const showRecentRef = useRef(() => {});
  const dataRef = useRef<Candle[]>(data);
  dataRef.current = data;
  const fittedSeriesKeyRef = useRef<string | null>(null);

  const [chartReady, setChartReady] = useState(false);
  const [chartType, setChartType] = useState<'candle' | 'area'>('candle');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [enabledMA, setEnabledMA] = useState<Record<MaKey, boolean>>({
    ma5: false,
    ma20: true,
    ma60: false,
  });
  const [enabledBB, setEnabledBB] = useState(false);
  const [hover, setHover] = useState<HoverInfo | null>(null);

  // Compute Moving Averages
  const maData = useMemo(() => {
    const out: Record<MaKey, Array<{ time: UTCTimestamp; value: number }>> = {
      ma5: [],
      ma20: [],
      ma60: [],
    };
    for (const { key, period } of MA_OPTIONS) {
      out[key] = computeMA(data, period);
    }
    return out;
  }, [data]);

  // Compute Bollinger Bands (20, 2σ)
  const { bbUpperData, bbLowerData, bbMap } = useMemo(() => {
    return computeBollingerBands(data, 20, 2);
  }, [data]);

  // Compute RSI-14
  const rsiMap = useMemo(() => {
    return computeRSIMap(data, 14);
  }, [data]);

  const bbMapRef = useRef(bbMap);
  bbMapRef.current = bbMap;
  const rsiMapRef = useRef(rsiMap);
  rsiMapRef.current = rsiMap;

  // Active Candle for OHLC HUD (hovered candle or the most recent candle)
  const latestCandle = data.length > 0 ? data[data.length - 1] : null;
  const activeCandle = hover?.candle ?? latestCandle;

  const activePrevCandle = useMemo(() => {
    if (!activeCandle || data.length < 2) return null;
    const idx = data.findIndex((c) => c.time === activeCandle.time);
    return idx > 0 ? data[idx - 1] : null;
  }, [activeCandle, data]);

  const candleChange = activeCandle
    ? activePrevCandle
      ? activeCandle.close - activePrevCandle.close
      : activeCandle.close - activeCandle.open
    : 0;

  const candleChangePercent = activeCandle
    ? activePrevCandle && activePrevCandle.close > 0
      ? ((activeCandle.close - activePrevCandle.close) / activePrevCandle.close) * 100
      : activeCandle.open > 0
      ? ((activeCandle.close - activeCandle.open) / activeCandle.open) * 100
      : 0
    : 0;

  const latestMa = useMemo(() => {
    const vals: Partial<Record<MaKey, number>> = {};
    for (const { key } of MA_OPTIONS) {
      const s = maData[key];
      if (s && s.length > 0) {
        vals[key] = s[s.length - 1].value;
      }
    }
    return vals;
  }, [maData]);

  const activeMa = hover?.ma ?? latestMa;

  const activeBb = useMemo(() => {
    if (hover) {
      return hover.bbUpper != null && hover.bbLower != null
        ? { upper: hover.bbUpper, lower: hover.bbLower }
        : null;
    }
    if (!activeCandle) return null;
    return bbMap.get(activeCandle.time) ?? null;
  }, [hover, activeCandle, bbMap]);

  const activeRsi = hover?.rsi ?? (activeCandle ? rsiMap.get(activeCandle.time) : undefined);

  // Toggle true Native Fullscreen + CSS Fullscreen
  const toggleFullscreen = useCallback(async (forceState?: boolean) => {
    const nextState = forceState !== undefined ? forceState : !isFullscreen;
    if (nextState) {
      setIsFullscreen(true);
      try {
        const el = wrapperRef.current || document.documentElement;
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if ((el as WebkitElement).webkitRequestFullscreen) {
          await (el as WebkitElement).webkitRequestFullscreen?.();
        }
      } catch {
        // Fallback: CSS fixed inset-0 handles viewport expansion
      }
    } else {
      setIsFullscreen(false);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (
          (document as WebkitDocument).webkitFullscreenElement &&
          (document as WebkitDocument).webkitExitFullscreen
        ) {
          await (document as WebkitDocument).webkitExitFullscreen?.();
        }
      } catch {
        // Fallback
      }
    }
  }, [isFullscreen]);

  // Sync state if user exits via browser native key (Esc, F11)
  useEffect(() => {
    const handleFsChange = () => {
      const isNative = Boolean(
        document.fullscreenElement || (document as WebkitDocument).webkitFullscreenElement,
      );
      if (!isNative && isFullscreen) {
        setIsFullscreen(false);
      }
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, [isFullscreen]);

  // Initialize Chart once on mount
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: isDark ? '#8b98b4' : '#5a6882',
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif',
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(12, 23, 51, 0.05)' },
        horzLines: { color: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(12, 23, 51, 0.05)' },
      },
      rightPriceScale: {
        borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)',
        scaleMargins: { top: 0.1, bottom: 0.2 },
      },
      timeScale: {
        borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)',
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: isDark ? 'rgba(255, 255, 255, 0.25)' : 'rgba(0, 0, 0, 0.18)',
          labelBackgroundColor: '#3a63e6',
        },
        horzLine: {
          color: isDark ? 'rgba(255, 255, 255, 0.25)' : 'rgba(0, 0, 0, 0.18)',
          labelBackgroundColor: '#3a63e6',
        },
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    });

    const candle = chart.addCandlestickSeries({
      upColor: '#12a066',
      downColor: '#dc4050',
      borderUpColor: '#12a066',
      borderDownColor: '#dc4050',
      wickUpColor: '#12a066',
      wickDownColor: '#dc4050',
    });

    const area = chart.addAreaSeries({
      topColor: 'rgba(58, 99, 230, 0.24)',
      bottomColor: 'rgba(58, 99, 230, 0)',
      lineColor: '#3a63e6',
      lineWidth: 2,
    });

    const volume = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      lastValueVisible: false,
      priceLineVisible: false,
      color: '#475569',
    });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    // MA Lines
    for (const { key, color } of MA_OPTIONS) {
      maSeriesRef.current[key] = chart.addLineSeries({
        color,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
    }

    // Bollinger Bands Lines
    bbUpperSeriesRef.current = chart.addLineSeries({
      color: '#6b7892',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    bbLowerSeriesRef.current = chart.addLineSeries({
      color: '#6b7892',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    candleRef.current = candle;
    areaRef.current = area;
    volumeRef.current = volume;

    chart.subscribeCrosshairMove((param: MouseEventParams) => {
      if (param.logical == null || !param.seriesData?.size) {
        setHover(null);
        return;
      }
      const latest = dataRef.current;
      const idx = Math.round(param.logical as unknown as number);
      const src = idx >= 0 && idx < latest.length ? latest[idx] : undefined;
      if (!src) {
        setHover(null);
        return;
      }

      const maVals: Partial<Record<MaKey, number>> = {};
      for (const { key } of MA_OPTIONS) {
        const series = maSeriesRef.current[key];
        if (!series) continue;
        const v = param.seriesData.get(series) as { value: number } | undefined;
        if (v) maVals[key] = v.value;
      }

      const bb = bbMapRef.current.get(src.time);
      const rsiVal = rsiMapRef.current.get(src.time);

      setHover({
        candle: src,
        ma: maVals,
        bbUpper: bb?.upper,
        bbLower: bb?.lower,
        rsi: rsiVal,
      });
    });

    setChartReady(true);

    return () => {
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      areaRef.current = null;
      volumeRef.current = null;
      maSeriesRef.current = { ma5: null, ma20: null, ma60: null };
      bbUpperSeriesRef.current = null;
      bbLowerSeriesRef.current = null;
      priceLinesRef.current = [];
      fittedSeriesKeyRef.current = null;
      setChartReady(false);
    };
    // 圖表只建立一次，深淺色由下面的 effect 更新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dynamic ResizeObserver for responsive chart resizing
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !chartRef.current) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height: observedHeight } = entry.contentRect;
        if (width > 0 && observedHeight > 0) {
          chartRef.current?.applyOptions({ width, height: observedHeight });
        }
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, [chartReady]);

  // Update height when changed in normal mode (responsive on mobile)
  useEffect(() => {
    if (!isFullscreen && containerRef.current) {
      const isMobile = window.innerWidth < 640;
      const targetHeight = isMobile ? Math.min(height, 330) : height;
      containerRef.current.style.height = `${targetHeight}px`;
    }
  }, [height, isFullscreen]);

  // Adjust margins and fitContent when toggling fullscreen
  useEffect(() => {
    if (!chartRef.current) return;

    if (isFullscreen) {
      // In fullscreen, give candles massive vertical space (5% top, 12% bottom)
      chartRef.current.applyOptions({
        rightPriceScale: {
          scaleMargins: { top: 0.05, bottom: 0.12 },
        },
      });
      volumeRef.current?.priceScale().applyOptions({
        scaleMargins: { top: 0.88, bottom: 0 },
      });
    } else {
      chartRef.current.applyOptions({
        rightPriceScale: {
          scaleMargins: { top: 0.1, bottom: 0.2 },
        },
      });
      volumeRef.current?.priceScale().applyOptions({
        scaleMargins: { top: 0.82, bottom: 0 },
      });
    }

    const timer = setTimeout(() => {
      if (containerRef.current) {
        const { clientWidth, clientHeight } = containerRef.current;
        if (clientWidth > 0 && clientHeight > 0) {
          chartRef.current?.applyOptions({ width: clientWidth, height: clientHeight });
        }
      }
      showRecentRef.current();
    }, 60);
    return () => clearTimeout(timer);
  }, [isFullscreen]);

  // Keyboard shortcuts in Fullscreen (Esc: Exit, F: Fit, 1/2/3: Resolution, ArrowLeft/Right: Watchlist)
  useEffect(() => {
    if (!isFullscreen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        toggleFullscreen(false);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        chartRef.current?.timeScale().fitContent();
      } else if (e.key === '1' && onResolutionChange) {
        e.preventDefault();
        onResolutionChange('1D');
      } else if (e.key === '2' && onResolutionChange) {
        e.preventDefault();
        onResolutionChange('1W');
      } else if (e.key === '3' && onResolutionChange) {
        e.preventDefault();
        onResolutionChange('1M');
      } else if (
        e.key === 'ArrowLeft' &&
        watchlist &&
        watchlist.length > 1 &&
        onSelectSymbol &&
        symbol
      ) {
        const idx = watchlist.indexOf(symbol);
        if (idx > 0) {
          e.preventDefault();
          onSelectSymbol(watchlist[idx - 1]);
        } else if (idx === 0) {
          e.preventDefault();
          onSelectSymbol(watchlist[watchlist.length - 1]);
        }
      } else if (
        e.key === 'ArrowRight' &&
        watchlist &&
        watchlist.length > 1 &&
        onSelectSymbol &&
        symbol
      ) {
        const idx = watchlist.indexOf(symbol);
        if (idx >= 0 && idx < watchlist.length - 1) {
          e.preventDefault();
          onSelectSymbol(watchlist[idx + 1]);
        } else if (idx === watchlist.length - 1) {
          e.preventDefault();
          onSelectSymbol(watchlist[0]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen, toggleFullscreen, onResolutionChange, watchlist, symbol, onSelectSymbol]);

  // Lock body scroll in fullscreen mode
  useEffect(() => {
    if (isFullscreen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [isFullscreen]);

  // React to Theme Changes
  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.applyOptions({
      layout: {
        textColor: isDark ? '#8b98b4' : '#5a6882',
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(12, 23, 51, 0.05)' },
        horzLines: { color: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(12, 23, 51, 0.05)' },
      },
      rightPriceScale: { borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)' },
      timeScale: { borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)' },
      crosshair: {
        vertLine: {
          color: isDark ? 'rgba(255, 255, 255, 0.25)' : 'rgba(0, 0, 0, 0.18)',
        },
        horzLine: {
          color: isDark ? 'rgba(255, 255, 255, 0.25)' : 'rgba(0, 0, 0, 0.18)',
        },
      },
    });
  }, [isDark]);

  // Update Data and Indicators
  useEffect(() => {
    if (!chartReady || !candleRef.current || !areaRef.current || !volumeRef.current) return;

    const candleSeries = candleRef.current;
    const areaSeries = areaRef.current;
    const volumeSeries = volumeRef.current;

    const candles = data.map((c) => ({
      time: c.time as unknown as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    const areaPoints = data.map((c) => ({
      time: c.time as unknown as UTCTimestamp,
      value: c.close,
    }));

    const volumes = data.map((c) => ({
      time: c.time as unknown as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? 'rgba(18, 160, 102, 0.4)' : 'rgba(220, 64, 80, 0.4)',
    }));

    if (chartType === 'candle') {
      candleSeries.setData(candles);
      areaSeries.setData([]);
    } else {
      areaSeries.setData(areaPoints);
      candleSeries.setData([]);
    }

    volumeSeries.setData(volumes);

    // Update Moving Averages
    for (const { key } of MA_OPTIONS) {
      const series = maSeriesRef.current[key];
      if (!series) continue;
      series.setData(enabledMA[key] ? maData[key] : []);
    }

    // Update Bollinger Bands
    if (bbUpperSeriesRef.current && bbLowerSeriesRef.current) {
      bbUpperSeriesRef.current.setData(enabledBB ? bbUpperData : []);
      bbLowerSeriesRef.current.setData(enabledBB ? bbLowerData : []);
    }

    // 52-week High/Low price reference lines
    const activeSeries = chartType === 'candle' ? candleSeries : areaSeries;
    // 切換圖表類型時，舊的線屬於另一條序列
    priceLinesRef.current.forEach(({ series, line }) => series.removePriceLine(line));
    priceLinesRef.current = [];
    const addPriceLine = (options: CreatePriceLineOptions) =>
      priceLinesRef.current.push({ series: activeSeries, line: activeSeries.createPriceLine(options) });

    const high52 = fiftyTwoWeekHigh ?? quote?.fiftyTwoWeekHigh;
    const low52 = fiftyTwoWeekLow ?? quote?.fiftyTwoWeekLow;

    if (high52) {
      addPriceLine({
        price: high52,
        color: 'rgba(18, 160, 102, 0.6)',
        lineStyle: LineStyle.Dashed,
        lineWidth: 1,
        axisLabelVisible: true,
        title: '一年高',
      });
    }
    if (low52) {
      addPriceLine({
        price: low52,
        color: 'rgba(220, 64, 80, 0.6)',
        lineStyle: LineStyle.Dashed,
        lineWidth: 1,
        axisLabelVisible: true,
        title: '一年低',
      });
    }

    // Event Markers
    if (markers && markers.length > 0) {
      const seriesMarkers: SeriesMarker<Time>[] = markers
        .slice()
        .sort((a, b) => a.time.localeCompare(b.time))
        .map((m) => ({
          time: m.time as unknown as Time,
          position: m.position,
          color: m.color,
          shape: m.shape,
          text: m.text,
        }));
      activeSeries.setMarkers(seriesMarkers);
    } else {
      activeSeries.setMarkers([]);
    }

    if (data.length > 0) {
      const seriesKey = `${data[0].time}|${resolution}|${chartType}`;
      if (fittedSeriesKeyRef.current !== seriesKey) {
        showRecentRef.current();
        fittedSeriesKeyRef.current = seriesKey;
      }
    }
  }, [
    chartReady,
    data,
    chartType,
    enabledMA,
    enabledBB,
    maData,
    bbUpperData,
    bbLowerData,
    fiftyTwoWeekHigh,
    fiftyTwoWeekLow,
    quote,
    markers,
    resolution,
  ]);

  /** 剛打開時只看最近一段，K 線才看得清楚；日K 約一年，手機約半年 */
  function showRecent() {
    const bars = (containerRef.current?.clientWidth ?? 0) < 560 ? 125 : 250;
    setRangeBars(data.length > bars ? bars : 'all');
  }
  showRecentRef.current = showRecent;

  function setRangeBars(bars: number | 'all') {
    const chart = chartRef.current;
    if (!chart || data.length === 0) return;
    if (bars === 'all') {
      chart.timeScale().fitContent();
      return;
    }
    const to = (data.length - 1) as unknown as Logical;
    const from = Math.max(0, data.length - 1 - bars) as unknown as Logical;
    const range: LogicalRange = { from, to };
    chart.timeScale().setVisibleLogicalRange(range);
  }

  const typeToggle = (
    <div className="segment shrink-0" role="group" aria-label="圖表類型">
      {(
        [
          ['candle', 'K 線', CandlestickChart],
          ['area', '走勢', LineChartIcon],
        ] as const
      ).map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          aria-pressed={chartType === key}
          onClick={() => setChartType(key)}
          className={cn(
            'segment-item inline-flex items-center gap-1',
            chartType === key && 'segment-item-on',
          )}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );

  const indicators = (
    <div className="flex shrink-0 items-center" role="group" aria-label="技術指標">
      {MA_OPTIONS.map((m) => (
        <IndicatorToggle
          key={m.key}
          label={`${m.period} 均`}
          title={`${m.period} 根 K 線的移動平均`}
          color={m.color}
          on={enabledMA[m.key]}
          onClick={() => setEnabledMA((s) => ({ ...s, [m.key]: !s[m.key] }))}
        />
      ))}
      <IndicatorToggle
        label="布林"
        title="布林通道：20 均線上下兩個標準差"
        color={BB_COLOR}
        on={enabledBB}
        onClick={() => setEnabledBB((v) => !v)}
      />
    </div>
  );

  // 資料長度不夠的範圍按了和「全部」一樣，就不列出來
  const ranges = (
    <div className="flex shrink-0 items-center" role="group" aria-label="顯示範圍">
      {TIME_RANGES.filter((x) => x.months === 'all' || x.months * barsPerMonth < data.length).map(
        (x) => (
          <button
            key={x.label}
            type="button"
            onClick={() => setRangeBars(x.months === 'all' ? 'all' : x.months * barsPerMonth)}
            className="whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
          >
            {x.label}
          </button>
        ),
      )}
    </div>
  );

  // 游標所在（沒有時為最新一根）的數值，放在圖外面，不遮住 K 線
  const readout = activeCandle && (
    <p className="num flex flex-wrap items-baseline gap-x-3 gap-y-0.5 font-num text-xs text-slate-500 dark:text-zinc-400">
      <span className="font-semibold text-slate-900 dark:text-zinc-100">{activeCandle.time}</span>
      <Value label="開">{formatNumber(activeCandle.open)}</Value>
      <Value label="高">{formatNumber(activeCandle.high)}</Value>
      <Value label="低">{formatNumber(activeCandle.low)}</Value>
      <Value label="收">{formatNumber(activeCandle.close)}</Value>
      <span className={cn('font-semibold', changeColor(candleChange))}>
        {formatPercent(candleChangePercent)}
      </span>
      <Value label="量">{formatLarge(activeCandle.volume)}</Value>
      {MA_OPTIONS.map((m) =>
        enabledMA[m.key] && activeMa[m.key] != null ? (
          <Value key={m.key} label={`${m.period} 均`} color={m.color}>
            {formatNumber(activeMa[m.key]!)}
          </Value>
        ) : null,
      )}
      {enabledBB && activeBb && (
        <Value label="布林" color={BB_COLOR}>
          {formatNumber(activeBb.lower)}–{formatNumber(activeBb.upper)}
        </Value>
      )}
      {activeRsi != null && (
        <Value label="RSI">
          {activeRsi.toFixed(0)}
          {activeRsi >= 70 ? '（偏熱）' : activeRsi <= 30 ? '（偏冷）' : ''}
        </Value>
      )}
    </p>
  );

  return (
    <div
      ref={wrapperRef}
      className={
        isFullscreen
          ? 'fixed inset-x-0 top-0 z-50 flex h-[100dvh] flex-col overflow-hidden bg-white pb-safe pt-safe px-safe dark:bg-zinc-950'
          : 'w-full'
      }
    >
      {isFullscreen ? (
        <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200/80 px-4 py-2 dark:border-zinc-800">
          <p className="num flex min-w-0 items-baseline gap-2 font-num">
            <span className="truncate text-base font-bold text-slate-900 dark:text-zinc-100">
              {name ?? symbol}
            </span>
            {quote && (
              <>
                <span className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  {formatNumber(quote.price)}
                </span>
                <span className={cn('text-xs font-semibold', changeColor(quote.change))}>
                  {formatPercent(quote.changePercent)}
                </span>
              </>
            )}
          </p>
          <div className="no-scrollbar order-last flex min-w-0 basis-full items-center gap-2 overflow-x-auto md:order-none md:flex-1 md:basis-0">
            {watchlist && watchlist.length > 1 && onSelectSymbol && (
              <select
                aria-label="切換自選股"
                value={symbol && watchlist.includes(symbol) ? symbol : ''}
                onChange={(e) => onSelectSymbol(e.target.value)}
                className="input w-auto shrink-0 py-1 text-xs"
              >
                {(!symbol || !watchlist.includes(symbol)) && <option value="">自選股</option>}
                {watchlist.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            )}
            {onResolutionChange && (
              <ResolutionSegment value={resolution} onChange={onResolutionChange} />
            )}
            {typeToggle}
            {indicators}
            {ranges}
          </div>
          <button
            type="button"
            onClick={() => void toggleFullscreen(false)}
            className="btn ml-auto shrink-0"
            aria-label="離開全螢幕"
            title="Esc 離開、F 顯示全部、1/2/3 切換週期、左右鍵切換自選股"
          >
            <Minimize2 className="h-4 w-4" aria-hidden />
            離開
          </button>
        </header>
      ) : (
        <div className="mb-2 flex items-center gap-2">
          <div className="no-scrollbar flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            {typeToggle}
            {indicators}
            {ranges}
          </div>
          <button
            type="button"
            onClick={() => void toggleFullscreen(true)}
            className="btn-icon self-start"
            title="全螢幕"
            aria-label="全螢幕看圖"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className={cn('min-h-[2.25rem]', isFullscreen && 'px-4 pt-2')}>{readout}</div>

      <div className={cn('relative w-full', isFullscreen && 'min-h-0 flex-1')}>
        <div
          ref={containerRef}
          className="w-full"
          style={{ height: isFullscreen ? '100%' : `${height}px` }}
        />
      </div>
    </div>
  );
}

function IndicatorToggle({
  label,
  title,
  color,
  on,
  onClick,
}: {
  label: string;
  title: string;
  color: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold transition-colors hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08]',
        on ? 'text-slate-900 dark:text-zinc-100' : 'text-slate-500 dark:text-zinc-400',
      )}
    >
      <span
        aria-hidden
        className={cn('h-[3px] w-3 rounded-full', !on && 'opacity-30')}
        style={{ backgroundColor: color }}
      />
      {label}
    </button>
  );
}

function Value({
  label,
  color,
  children,
}: {
  label: string;
  color?: string;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-baseline gap-1">
      {color && (
        <span
          aria-hidden
          className="h-[3px] w-3 self-center rounded-full"
          style={{ backgroundColor: color }}
        />
      )}
      {label}
      <span className="font-semibold text-slate-900 dark:text-zinc-100">{children}</span>
    </span>
  );
}

function computeMA(
  data: Candle[],
  period: number,
): Array<{ time: UTCTimestamp; value: number }> {
  const out: Array<{ time: UTCTimestamp; value: number }> = [];
  let sum = 0;
  for (let i = 0; i < data.length; i += 1) {
    sum += data[i].close;
    if (i >= period) sum -= data[i - period].close;
    if (i >= period - 1) {
      out.push({ time: data[i].time as unknown as UTCTimestamp, value: sum / period });
    }
  }
  return out;
}

function computeBollingerBands(
  data: Candle[],
  period = 20,
  stdDevMultiplier = 2,
) {
  const upperData: Array<{ time: UTCTimestamp; value: number }> = [];
  const lowerData: Array<{ time: UTCTimestamp; value: number }> = [];
  const bbMap = new Map<string, { upper: number; lower: number }>();

  if (data.length < period) {
    return { bbUpperData: upperData, bbLowerData: lowerData, bbMap };
  }

  for (let i = period - 1; i < data.length; i += 1) {
    const slice = data.slice(i - period + 1, i + 1);
    const mean = slice.reduce((acc, c) => acc + c.close, 0) / period;
    const variance =
      slice.reduce((acc, c) => acc + Math.pow(c.close - mean, 2), 0) / period;
    const stdDev = Math.sqrt(variance);

    const upper = Math.round((mean + stdDevMultiplier * stdDev) * 100) / 100;
    const lower = Math.round((mean - stdDevMultiplier * stdDev) * 100) / 100;
    const time = data[i].time;

    upperData.push({ time: time as unknown as UTCTimestamp, value: upper });
    lowerData.push({ time: time as unknown as UTCTimestamp, value: lower });
    bbMap.set(time, { upper, lower });
  }

  return { bbUpperData: upperData, bbLowerData: lowerData, bbMap };
}

function computeRSIMap(data: Candle[], period = 14): Map<string, number> {
  const map = new Map<string, number>();
  if (data.length <= period) return map;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = data[i].close - data[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  let rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  let rsi = 100 - 100 / (1 + rs);
  map.set(data[period].time, Math.round(rsi * 10) / 10);

  for (let i = period + 1; i < data.length; i += 1) {
    const diff = data[i].close - data[i - 1].close;
    const currentGain = diff > 0 ? diff : 0;
    const currentLoss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + currentGain) / period;
    avgLoss = (avgLoss * (period - 1) + currentLoss) / period;
    rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    rsi = 100 - 100 / (1 + rs);
    map.set(data[i].time, Math.round(rsi * 10) / 10);
  }

  return map;
}
