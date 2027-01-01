import { Link } from 'react-router-dom';
import { CLOUD_ENABLED } from '@/lib/cloud';
import { useStockStore } from '@/store/useStockStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useToast } from '@/lib/toast';

export function DemoNoticeBanner() {
  const isDemo = useStockStore((s) => s.isDemo);
  const clearDemoData = useStockStore((s) => s.clearDemoData);
  const user = useAuthStore((s) => s.user);
  const toast = useToast();

  if (!isDemo) return null;

  function handleReset() {
    clearDemoData();
    toast.success('示範資料已移除，你自己記的還在');
  }

  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-brand/[0.07] py-2 pl-4 pr-2 text-xs dark:bg-brand/20">
      <p className="min-w-0 py-1 text-slate-700 dark:text-zinc-300">
        <strong className="font-semibold text-slate-900 dark:text-zinc-50">目前是示範帳本。</strong>{' '}
        持股與淨值都是範例，移除後就能記自己的。
      </p>
      <div className="flex shrink-0 items-center gap-1">
        {CLOUD_ENABLED && !user && (
          <Link
            to="/register"
            className="rounded-xl px-3 py-2 font-semibold text-brand transition-colors hover:bg-brand/10"
          >
            註冊帳號
          </Link>
        )}
        <button type="button" onClick={handleReset} className="btn">
          移除示範資料
        </button>
      </div>
    </div>
  );
}
