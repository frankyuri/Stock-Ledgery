import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * 換頁時回到頂端，按上一頁時回到原本的位置。
 * 桌面捲動的是整個網頁，上一頁的位置由瀏覽器還原；
 * 手機捲動的是內容區（見 AppLayout），瀏覽器不會處理，要自己記。
 */
export function usePageScroll<T extends HTMLElement>() {
  const { key, pathname } = useLocation();
  const navigationType = useNavigationType();
  const ref = useRef<T>(null);
  const positions = useRef(new Map<string, number>());
  const current = useRef({ key, pathname });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const remember = () => positions.current.set(current.current.key, el.scrollTop);
    el.addEventListener('scroll', remember, { passive: true });
    return () => el.removeEventListener('scroll', remember);
  }, []);

  useLayoutEffect(() => {
    const samePage = current.current.pathname === pathname;
    current.current = { key, pathname };
    const el = ref.current;
    if (!el) return;

    if (navigationType !== 'POP') {
      if (samePage) return;
      window.scrollTo(0, 0);
      el.scrollTop = 0;
      return;
    }

    const target = positions.current.get(key) ?? 0;
    if (target === 0) {
      el.scrollTop = 0;
      return;
    }
    // 圖表與表格可能晚幾格才撐開高度；使用者自己開始滑就停止
    let frame = 0;
    let tries = 0;
    const stop = () => cancelAnimationFrame(frame);
    const restore = () => {
      el.scrollTop = target;
      if (Math.abs(el.scrollTop - target) > 1 && tries++ < 40) {
        frame = requestAnimationFrame(restore);
      }
    };
    restore();
    el.addEventListener('touchstart', stop, { passive: true, once: true });
    return () => {
      stop();
      el.removeEventListener('touchstart', stop);
    };
  }, [key, pathname, navigationType]);

  return ref;
}
