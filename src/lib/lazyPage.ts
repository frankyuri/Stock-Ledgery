import { lazy, type ComponentType } from 'react';

/**
 * 延遲載入元件。重新部署後舊檔名會失效，第一次載入失敗時自動重新整理一次，
 * 再失敗才交給 ErrorBoundary。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 與 React.lazy 的型別一致
export function lazyRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  name: string,
) {
  return lazy(async () => {
    const key = `chunk_retry_${name}`;
    const hasRetried = sessionStorage.getItem(key);
    try {
      const module = await factory();
      sessionStorage.removeItem(key);
      return module;
    } catch (error) {
      if (!hasRetried) {
        sessionStorage.setItem(key, 'true');
        window.location.reload();
        return new Promise<{ default: T }>(() => {});
      }
      sessionStorage.removeItem(key);
      throw error;
    }
  });
}

type Loader = () => Promise<unknown>;

/** 網址第一段 → 該頁的載入函式 */
const loaders = new Map<string, Loader>();

/** 側欄上的頁面：除了延遲載入，也登記起來供預先載入 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上
export function lazyPage<T extends ComponentType<any>>(
  segment: string,
  factory: () => Promise<{ default: T }>,
  name: string,
) {
  loaders.set(segment, factory);
  return lazyRetry(factory, name);
}

export function pageSegment(pathname: string): string {
  return pathname.replace(/^\/+/, '').split('/')[0];
}

/** 失敗不處理：真的打開那一頁時會再載入一次 */
export function prefetchPage(pathname: string): Promise<void> {
  const load = loaders.get(pageSegment(pathname));
  return load ? load().then(() => undefined, () => undefined) : Promise.resolve();
}

/** 趁瀏覽器有空時逐頁載入，之後切換就不用等網路。開省流量模式時不做。 */
export function prefetchAllPages(): () => void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return () => {};

  let cancelled = false;
  const queue = [...loaders.values()];
  // Safari 沒有 requestIdleCallback
  const whenIdle = (fn: () => void) =>
    'requestIdleCallback' in window
      ? void window.requestIdleCallback(fn, { timeout: 2000 })
      : void setTimeout(fn, 200);
  const next = () => {
    const load = queue.shift();
    if (!load || cancelled) return;
    load().then(
      () => whenIdle(next),
      () => undefined, // 離線或網路不穩，這次先不載
    );
  };
  const timer = window.setTimeout(() => whenIdle(next), 1500);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
