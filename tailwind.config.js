/**
 * 「積色」設計系統（docs/design/patient-pigment.md）
 * 一種顏料（群青）、一個冷灰底、一個只用來標示「現在位置」的橘色刻度。
 * 會隨深淺色改變的顏色放在 src/index.css 的 CSS 變數，這裡只做對應。
 */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: token('brand'),
          hover: token('brand-hover'),
          dark: token('brand-hover'),
          soft: 'rgb(var(--brand) / 0.08)',
        },
        accent: token('accent'),
        canvas: token('canvas'),
        hero: token('hero'),
        ink: {
          DEFAULT: '#0c1733',
          soft: '#34415e',
          mute: '#5a6882',
          faint: '#8492ab',
        },
        surface: {
          DEFAULT: token('canvas'),
          muted: '#ebeff5',
          card: '#ffffff',
          border: '#dce2ec',
        },
        up: token('up'),
        down: token('down'),

        // 覆寫 Tailwind 內建色階，讓既有 class 直接落在同一組色相上
        slate: {
          50: '#f5f7fa',
          100: '#ebeff5',
          200: '#dce2ec',
          300: '#c0cad9',
          400: '#8492ab',
          500: '#5a6882',
          600: '#43506b',
          700: '#2f3b56',
          800: '#1c2742',
          900: '#0c1733',
          950: '#070e22',
        },
        zinc: {
          50: '#f5f7fb',
          100: '#e7ebf4',
          200: '#cbd3e3',
          300: '#a9b4cb',
          400: '#8b98b4',
          500: '#6e7b99',
          600: '#4b5776',
          700: '#2b3654',
          800: '#1b2440',
          900: '#111a2e',
          950: '#080d1a',
        },
        blue: {
          50: '#eef3ff',
          100: '#dce6ff',
          200: '#bbcdff',
          300: '#8facff',
          400: '#6e90fa',
          500: '#3a63e6',
          600: '#1a45cc',
          700: '#0f34a8',
          800: '#0a2a87',
          900: '#0a2368',
          950: '#0a1a4a',
        },
      },
      // 同一個語意色，當文字時在深色底需要更亮，當色塊時需要能襯白字
      textColor: {
        brand: token('brand-text'),
        up: token('up-text'),
        down: token('down-text'),
      },
      fontFamily: {
        sans: [
          '"Instrument Sans"',
          '"Noto Sans TC"',
          '-apple-system',
          'BlinkMacSystemFont',
          '"PingFang TC"',
          '"Microsoft JhengHei"',
          'sans-serif',
        ],
        // 金額、股數、百分比：與內文同字體，數字等寬（見 index.css 的 .font-num）
        num: ['"Instrument Sans"', '"Noto Sans TC"', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        xs: 'none',
        sm: '0 1px 2px 0 rgb(12 23 51 / 0.06)',
        card: '0 1px 2px 0 rgb(12 23 51 / 0.04)',
        pop: '0 12px 32px -8px rgb(12 23 51 / 0.22), 0 2px 6px -2px rgb(12 23 51 / 0.1)',
        glass: '0 24px 64px -16px rgb(12 23 51 / 0.35)',
      },
    },
  },
  plugins: [],
};
