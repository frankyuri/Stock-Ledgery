import { useEffect, useRef, useState, type ReactNode } from 'react';

/** 快捲到時才畫出內容，先佔好高度，版面不會跳動。用在一頁有很多圖表的地方 */
export function WhenVisible({ height, children }: { height: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    // 手機上捲動的是 main，要以它為基準，rootMargin 才有作用
    const main = el.closest('main');
    const root = main && getComputedStyle(main).overflowY === 'auto' ? main : null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setVisible(true);
      },
      { root, rootMargin: '400px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div ref={ref} style={{ minHeight: height }}>
      {visible && children}
    </div>
  );
}
