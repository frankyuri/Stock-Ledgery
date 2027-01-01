import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { BottomNav } from './BottomNav';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { DemoNoticeBanner } from '@/components/ui/DemoNoticeBanner';
import { InstallBanner } from '@/components/pwa/InstallBanner';
import { SyncNotice } from '@/components/ui/SyncNotice';
import { useAutoSync } from '@/lib/hooks/useAutoSync';
import { useAutoSnapshot } from '@/lib/hooks/useAutoSnapshot';
import { useFxSync } from '@/lib/hooks/useFxSync';
import { usePageScroll } from '@/lib/hooks/usePageScroll';
import { prefetchPage } from '@/lib/lazyPage';

export function AppLayout() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  const mainRef = usePageScroll<HTMLElement>();
  useFxSync();
  useAutoSync();
  useAutoSnapshot();

  // 切換頁面時自動關掉行動版抽屜
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  // 游標移到或手指碰到連結時就先載入那一頁
  useEffect(() => {
    const base = import.meta.env.BASE_URL.replace(/\/$/, '');
    const onIntent = (e: Event) => {
      const link = e.target instanceof Element ? e.target.closest('a') : null;
      if (link && link.origin === window.location.origin) {
        void prefetchPage(link.pathname.slice(base.length));
      }
    };
    document.addEventListener('pointerover', onIntent, { passive: true });
    document.addEventListener('touchstart', onIntent, { passive: true });
    return () => {
      document.removeEventListener('pointerover', onIntent);
      document.removeEventListener('touchstart', onIntent);
    };
  }, []);

  // Lock body scroll when mobile drawer is open
  useEffect(() => {
    if (drawerOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [drawerOpen]);

  // 手機上外框固定、只有 main 捲動。若讓整個網頁捲動，iPhone 滑到底回彈或網址列縮放時，
  // 會把頁首與底部導覽列一起拉走
  return (
    <div className="flex min-h-screen px-safe max-md:fixed max-md:inset-0 max-md:min-h-0">
      <Sidebar open={drawerOpen} onClose={() => setDrawerOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header onMenuClick={() => setDrawerOpen(true)} />
        <main
          ref={mainRef}
          className="mx-auto w-full max-w-7xl flex-1 px-3.5 pb-8 pt-2 max-md:min-h-0 max-md:overflow-y-auto max-md:overflow-x-hidden max-md:overscroll-contain sm:px-5 md:px-8 md:pb-12 md:pt-4"
        >
          <InstallBanner />
          <SyncNotice />
          <DemoNoticeBanner />
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
        <BottomNav onOpenMenu={() => setDrawerOpen(true)} />
      </div>
    </div>
  );
}
