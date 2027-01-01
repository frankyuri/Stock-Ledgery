import type { ReactNode } from 'react';
import { useStockStore } from '@/store/useStockStore';
import { useToast } from '@/lib/toast';

/** 還沒有資料時的版面：說明這頁能做什麼，並給出下一步 */
export function EmptyState({
  title,
  children,
  actions,
  demo = true,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  demo?: boolean;
}) {
  const toast = useToast();
  return (
    <div className="card px-6 py-14 text-center sm:py-20">
      <div className="ticks mx-auto flex h-8 w-[93px] items-end bg-slate-200 dark:bg-zinc-700" aria-hidden />
      <h2 className="mt-6 text-lg font-bold text-slate-900 dark:text-zinc-100">{title}</h2>
      <p className="mx-auto mt-2 max-w-[46ch] text-sm text-slate-500 dark:text-zinc-400">{children}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2.5">
        {actions}
        {demo && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (useStockStore.getState().loadDemoData()) toast.success('已載入示範帳本');
              else toast.warning('帳本裡已有你的紀錄，沒有載入示範資料');
            }}
          >
            先看示範帳本
          </button>
        )}
      </div>
    </div>
  );
}
