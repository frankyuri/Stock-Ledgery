import { useState, useEffect } from 'react';
import { Smartphone, X, CheckCircle2 } from 'lucide-react';
import { usePWAInstall } from '@/lib/hooks/usePWAInstall';
import { InstallPromptModal } from './InstallPromptModal';

export function InstallBanner() {
  const {
    isInstalled,
    isIOS,
    isSafari,
    isInAppBrowser,
    canPromptDirectly,
    modalOpen,
    setModalOpen,
    triggerInstall,
  } = usePWAInstall();

  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    // Only show if not installed and not dismissed previously in this session/device
    if (!isInstalled) {
      const isDismissed = localStorage.getItem('stocktify_pwa_banner_dismissed');
      if (!isDismissed) {
        setDismissed(false);
      }
    }
  }, [isInstalled]);

  const handleDismiss = () => {
    setDismissed(true);
    localStorage.setItem('stocktify_pwa_banner_dismissed', 'true');
  };

  return (
    <>
      {!dismissed && !isInstalled && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl bg-white p-3 dark:bg-zinc-900 md:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <Smartphone className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-zinc-100">加到主畫面</p>
              <p className="text-xs text-slate-500 dark:text-zinc-400">從桌面圖示直接打開</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={triggerInstall}
              className="btn px-3"
            >
              加入
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              className="btn-icon h-8 w-8"
              aria-label="關閉提示"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* When installed, show subtle confirmation if needed or nothing */}
      {isInstalled && (
        <div className="sr-only">
          <CheckCircle2 /> 已安裝至主畫面
        </div>
      )}

      <InstallPromptModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        isIOS={isIOS}
        isSafari={isSafari}
        isInAppBrowser={isInAppBrowser}
        canPromptDirectly={canPromptDirectly}
        onDirectPrompt={triggerInstall}
      />
    </>
  );
}
