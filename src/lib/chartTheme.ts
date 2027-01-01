import { ColorType, type DeepPartial, type ChartOptions } from 'lightweight-charts';

/**
 * 圖表用色。分類色已用色盲模擬與對比檢查過（深淺色各一組），
 * 依固定順序指派，不循環；超過 7 類時合併成「其他」。
 */
export const CATEGORICAL = {
  light: ['#1a45cc', '#e0762f', '#0e9c8c', '#8a5bd6', '#c29a12', '#c2417c', '#4fa3e8'],
  dark: ['#5b82ff', '#d97a3a', '#1fae9b', '#a07be6', '#b8921c', '#db6398', '#4fa3d8'],
} as const;

export const OTHER_COLOR = { light: '#6b7892', dark: '#6e7b99' } as const;

export interface ChartPalette {
  text: string;
  grid: string;
  border: string;
  crosshair: string;
  label: string;
  primary: string;
  primaryFill: string;
  primaryFade: string;
  reference: string;
  goal: string;
  up: string;
  down: string;
  upSoft: string;
  downSoft: string;
  downFill: string;
}

const LIGHT: ChartPalette = {
  text: '#5a6882',
  grid: 'rgba(12, 23, 51, 0.05)',
  border: 'rgba(12, 23, 51, 0.1)',
  crosshair: 'rgba(12, 23, 51, 0.3)',
  label: '#1a45cc',
  primary: '#1a45cc',
  primaryFill: 'rgba(26, 69, 204, 0.2)',
  primaryFade: 'rgba(26, 69, 204, 0)',
  reference: '#6b7892',
  goal: '#e0762f',
  up: '#0a8350',
  down: '#cf2a3c',
  upSoft: 'rgba(10, 131, 80, 0.35)',
  downSoft: 'rgba(207, 42, 60, 0.35)',
  downFill: 'rgba(207, 42, 60, 0.22)',
};

const DARK: ChartPalette = {
  text: '#8b98b4',
  grid: 'rgba(255, 255, 255, 0.05)',
  border: 'rgba(255, 255, 255, 0.1)',
  crosshair: 'rgba(255, 255, 255, 0.35)',
  label: '#3a63e6',
  primary: '#7c9bff',
  primaryFill: 'rgba(124, 155, 255, 0.24)',
  primaryFade: 'rgba(124, 155, 255, 0)',
  reference: '#8b98b4',
  goal: '#d97a3a',
  up: '#2fbf82',
  down: '#f0606f',
  upSoft: 'rgba(47, 191, 130, 0.4)',
  downSoft: 'rgba(240, 96, 111, 0.4)',
  downFill: 'rgba(240, 96, 111, 0.26)',
};

export function chartPalette(isDark: boolean): ChartPalette {
  return isDark ? DARK : LIGHT;
}

/** 所有 Lightweight Charts 共用的底圖設定 */
export function baseChartOptions(isDark: boolean): DeepPartial<ChartOptions> {
  const c = chartPalette(isDark);
  const line = { color: c.crosshair, labelBackgroundColor: c.label };
  return {
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: c.text,
      fontFamily: '"Instrument Sans", "Noto Sans TC", sans-serif',
    },
    grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
    rightPriceScale: { borderVisible: false },
    timeScale: { borderColor: c.border, timeVisible: false, secondsVisible: false },
    crosshair: { vertLine: line, horzLine: line },
  };
}
