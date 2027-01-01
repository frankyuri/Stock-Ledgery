import { useEffect } from 'react';
import { countUnsynced, useStockStore } from '@/store/useStockStore';

const REFRESH_MS = 5 * 60 * 1000;

/** 恢復連線時補送離線的異動；回到分頁時抓取其他裝置的更新 */
export function useAutoSync(): void {
  useEffect(() => {
    let last = Date.now();
    const sync = () => {
      last = Date.now();
      void useStockStore.getState().syncFromCloud();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - last > REFRESH_MS || countUnsynced(useStockStore.getState()) > 0) sync();
    };
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}
