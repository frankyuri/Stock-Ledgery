import { useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { useAuthStore } from '@/store/useAuthStore';
import { countUnsynced, useStockStore } from '@/store/useStockStore';

const BOX =
  'mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-amber-500/10 py-2 pl-4 pr-2 text-xs text-slate-700 dark:text-zinc-300';

/** 只在需要使用者決定或有東西沒存到雲端時出現 */
export function SyncNotice() {
  const user = useAuthStore((s) => s.user);
  const unmerged = useStockStore((s) => s.unmergedLocal);
  const failed = useStockStore(
    (s) =>
      s.transactions.filter((t) => t.syncState === 'failed').length +
      s.assets.filter((a) => a.syncState === 'failed').length,
  );
  const unsynced = useStockStore(countUnsynced);
  const error = useStockStore((s) => s.lastSyncError);
  const syncing = useStockStore((s) => s.isSyncing);
  const resolveUnmerged = useStockStore((s) => s.resolveUnmerged);
  const retryFailed = useStockStore((s) => s.retryFailed);
  const [discarding, setDiscarding] = useState(false);

  if (!user) return null;

  return (
    <>
      {unmerged.length > 0 && (
        <div className={BOX} role="status">
          <p className="min-w-0 py-1">
            <strong className="font-semibold text-slate-900 dark:text-zinc-50">
              這台裝置有 {unmerged.length} 筆登入前記的交易，雲端帳本裡沒有。
            </strong>{' '}
            {unmerged
              .slice(0, 3)
              .map((t) => `${t.tradedAt} ${t.symbol}`)
              .join('、')}
            {unmerged.length > 3 && ' 等'}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setDiscarding(true)}
              className="rounded-xl px-3 py-2 font-semibold text-slate-600 transition-colors hover:bg-slate-900/[0.06] dark:text-zinc-300 dark:hover:bg-white/[0.08]"
            >
              不要併入
            </button>
            <button
              type="button"
              onClick={() => void resolveUnmerged('merge')}
              disabled={syncing}
              className="btn btn-primary"
            >
              併入雲端帳本
            </button>
          </div>
        </div>
      )}
      {(error || failed > 0) && (
        <div className={BOX} role="status">
          <p className="min-w-0 py-1">
            <strong className="font-semibold text-slate-900 dark:text-zinc-50">
              {failed > 0
                ? `有 ${failed} 筆雲端沒有收下，只存在這台裝置。`
                : unsynced > 0
                  ? `有 ${unsynced} 筆異動還沒上傳。`
                  : '剛才的同步沒有完成。'}
            </strong>{' '}
            {failed > 0 ? '可以到交易紀錄看原因並修改。' : error}
          </p>
          <button
            type="button"
            onClick={() => void retryFailed()}
            disabled={syncing}
            className="btn shrink-0"
          >
            {syncing ? '同步中…' : '再試一次'}
          </button>
        </div>
      )}
      {discarding && (
        <ConfirmDialog
          title="捨棄這幾筆交易？"
          confirmLabel={`捨棄 ${unmerged.length} 筆`}
          danger
          onConfirm={() => void resolveUnmerged('discard')}
          onClose={() => setDiscarding(false)}
        >
          <p>這 {unmerged.length} 筆只存在這台裝置，捨棄後無法找回。雲端帳本不受影響。</p>
        </ConfirmDialog>
      )}
    </>
  );
}
