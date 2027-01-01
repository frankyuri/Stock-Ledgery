import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { todayISO } from '@/lib/date';
import { buildAutoSnapshots } from '@/lib/netWorth';
import { portfolioQueryOptions } from '@/lib/queries/portfolio';
import { AUTO_SNAPSHOT_NOTE, isDemoId } from '@/store/cloudSync';
import { useStockStore } from '@/store/useStockStore';

/** 每天第一次開啟時，用當下市值補一筆淨值快照 */
export function useAutoSnapshot() {
  const enabled = useStockStore((s) => s.autoSnapshot);
  const holdings = useStockStore((s) => s.holdings);
  const isDemo = useStockStore((s) => s.transactions.some((t) => isDemoId(t.id)));
  const { data } = useQuery(portfolioQueryOptions(holdings));
  const doneFor = useRef<string | null>(null);

  useEffect(() => {
    const today = todayISO();
    if (!enabled || isDemo || !data || doneFor.current === today) return;
    // 有標的抓不到報價時，市值會失真，這次先不記
    if (data.holdings.length === 0 || data.failed.length > 0) return;
    doneFor.current = today;

    const securities = new Map<string, number>();
    for (const h of data.holdings) {
      securities.set(h.currency, (securities.get(h.currency) ?? 0) + h.marketValue);
    }
    const { assets, addAssetSnapshot } = useStockStore.getState();
    const snapshots = buildAutoSnapshots(assets, securities, today, AUTO_SNAPSHOT_NOTE);
    void (async () => {
      for (const s of snapshots) await addAssetSnapshot(s);
    })();
  }, [enabled, isDemo, data]);
}
