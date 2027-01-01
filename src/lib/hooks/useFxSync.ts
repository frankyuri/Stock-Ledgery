import { useEffect } from 'react';
import { DEFAULT_FX_RATES } from '@/lib/fx';
import { fetchFxRates } from '@/services/stocks';
import { useStockStore } from '@/store/useStockStore';

const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const CURRENCIES = Object.keys(DEFAULT_FX_RATES).filter((c) => c !== 'TWD');

/** 每 6 小時更新一次市場匯率。抓不到就沿用上次的值，不影響其他功能 */
export function useFxSync(): void {
  const fxUpdatedAt = useStockStore((s) => s.fxUpdatedAt);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const last = useStockStore.getState().fxUpdatedAt;
      if (last && Date.now() - Date.parse(last) < MAX_AGE_MS) return;
      try {
        const rates = await fetchFxRates(CURRENCIES);
        if (!cancelled && rates.USD) useStockStore.getState().applyMarketRates(rates);
      } catch (err) {
        console.warn('[FX] 匯率更新失敗，沿用上次的值', err);
      }
    };
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fxUpdatedAt]);
}
