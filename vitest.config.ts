import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

// server/ 有自己的測試設定，用 npm --prefix server test 執行
export default mergeConfig(
  viteConfig,
  defineConfig({ test: { include: ['src/**/*.test.{ts,tsx}'] } }),
);
