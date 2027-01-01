import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Download, Upload } from 'lucide-react';
import { InstallPromptModal } from '@/components/pwa/InstallPromptModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MetricStrip } from '@/components/ui/MetricStrip';
import { PageHeader } from '@/components/ui/PageHeader';
import { Toggle } from '@/components/ui/Toggle';
import { CLOUD_ENABLED } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { downloadText } from '@/lib/csv';
import { todayISO } from '@/lib/date';
import { formatNumber } from '@/lib/format';
import { usePWAInstall } from '@/lib/hooks/usePWAInstall';
import { useToast } from '@/lib/toast';
import { useAuthStore } from '@/store/useAuthStore';
import {
  buildBackupSnapshot,
  countUnsynced,
  useStockStore,
  type BackupSnapshot,
} from '@/store/useStockStore';

function isBackup(x: unknown): x is BackupSnapshot {
  const o = x as Partial<BackupSnapshot> | null;
  return (
    !!o &&
    typeof o === 'object' &&
    Array.isArray(o.transactions) &&
    Array.isArray(o.assets) &&
    Array.isArray(o.watchlist)
  );
}

type Dialog =
  | { kind: 'restore'; backup: BackupSnapshot }
  | { kind: 'upload' }
  | { kind: 'download' }
  | { kind: 'clear' };

export function DataSettings() {
  const user = useAuthStore((s) => s.user);
  const store = useStockStore();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const install = usePWAInstall();
  const close = () => setDialog(null);

  const unsynced = user ? countUnsynced(store) : 0;
  const empty = store.transactions.length === 0 && store.assets.length === 0;

  function exportBackup() {
    const snapshot = buildBackupSnapshot();
    downloadText(
      `stocktify-backup-${todayISO()}.json`,
      JSON.stringify(snapshot, null, 2),
      'application/json;charset=utf-8',
    );
    toast.success(`已下載備份，共 ${snapshot.transactions.length} 筆交易`);
  }

  async function readBackup(file: File) {
    setFileError(null);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isBackup(parsed)) throw new Error('format');
      setDialog({ kind: 'restore', backup: parsed });
    } catch {
      setFileError(`「${file.name}」不是 Stocktify 的備份檔。要匯入券商對帳單，請到「交易紀錄」。`);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function restore(backup: BackupSnapshot) {
    const { imported, skipped } = store.importBackup(backup);
    if (skipped > 0) {
      toast.warning(`已還原 ${imported} 筆交易，另有 ${skipped} 筆內容不完整，沒有匯入`);
    } else toast.success(`已還原 ${imported} 筆交易`);
  }

  const syncError = () => useStockStore.getState().lastSyncError ?? '連不上雲端，請稍後再試';

  async function upload() {
    if (await store.replaceCloud()) toast.success('雲端已換成這台裝置的帳本');
    else toast.error(syncError());
  }

  async function download() {
    if (await store.reloadFromCloud()) toast.success('已換成雲端的帳本');
    else toast.error(syncError());
  }

  async function clear() {
    store.clearAllData();
    if (!user) toast.success('帳本已清空');
    else if (await store.replaceCloud()) toast.success('這台裝置和雲端的帳本都已清空');
    else toast.warning('這台裝置已清空；雲端會在下次連線時清空');
  }

  return (
    <div className="space-y-6">
      <PageHeader title="設定與備份" hint="幣別與匯率、雲端同步、備份檔，以及清空帳本。" />

      <MetricStrip
        items={[
          { label: '交易紀錄', value: formatNumber(store.transactions.length, 0) },
          { label: '淨值快照', value: formatNumber(store.assets.length, 0) },
          { label: '自選股', value: formatNumber(store.watchlist.length, 0) },
        ]}
      />

      <div className="card divide-y divide-slate-200/70 dark:divide-zinc-800">
        <Row title="顯示幣別" hint="所有頁面的金額都換算成這個幣別。">
          <Segment
            value={store.baseCurrency}
            options={[
              ['TWD', '新台幣'],
              ['USD', '美元'],
            ]}
            onChange={store.setBaseCurrency}
          />
        </Row>
        <FxRow />
        <div className="px-4 sm:px-6">
          <Toggle
            label="每天自動記錄淨值"
            hint="打開網站時，用當天的股價記一筆淨值；現金與負債沿用最近一次填的數字。"
            checked={store.autoSnapshot}
            onChange={store.setAutoSnapshot}
          />
        </div>
      </div>

      {CLOUD_ENABLED && (
        <section className="card divide-y divide-slate-200/70 dark:divide-zinc-800">
          <Row
            title="雲端同步"
            hint={
              !user
                ? '登入後，交易會自動存到雲端，換裝置也看得到。'
                : store.isSyncing
                  ? '同步中…'
                  : unsynced > 0
                    ? `以 ${user.email} 登入，還有 ${unsynced} 筆等待上傳。`
                    : `以 ${user.email} 登入，所有內容都已存到雲端。`
            }
          >
            {user ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={store.isSyncing}
                onClick={async () => {
                  if (await store.retryFailed()) toast.success('已是最新');
                  else toast.error(syncError());
                }}
              >
                立即同步
              </button>
            ) : (
              <>
                <Link to="/register" className="btn">
                  註冊
                </Link>
                <Link to="/login" className="btn btn-primary">
                  登入
                </Link>
              </>
            )}
          </Row>
          {user && (
            <Row
              title="兩邊不一致時"
              hint="平常會自動合併。只有想整份換掉其中一邊時才需要用到。"
            >
              <button type="button" className="btn" onClick={() => setDialog({ kind: 'download' })}>
                改用雲端的
              </button>
              <button type="button" className="btn" onClick={() => setDialog({ kind: 'upload' })}>
                改用這台的
              </button>
            </Row>
          )}
        </section>
      )}

      <section className="card divide-y divide-slate-200/70 dark:divide-zinc-800">
        <Row title="下載備份" hint="一個檔案包含所有交易、淨值與設定。內容沒有加密，請自行保管。">
          <button type="button" className="btn" onClick={exportBackup}>
            <Download className="h-4 w-4" aria-hidden />
            下載備份檔
          </button>
        </Row>
        <Row
          title="從備份還原"
          hint="以備份檔取代目前的帳本。"
          error={fileError}
        >
          <input
            ref={fileRef}
            id="backup-file"
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void readBackup(f);
            }}
          />
          <label
            htmlFor="backup-file"
            className="btn cursor-pointer [input:focus-visible+&]:ring-2 [input:focus-visible+&]:ring-blue-500"
          >
            <Upload className="h-4 w-4" aria-hidden />
            選擇備份檔
          </label>
        </Row>
      </section>

      <section className="card divide-y divide-slate-200/70 dark:divide-zinc-800">
        {!install.isInstalled && (
          <Row title="加到手機主畫面" hint="像 App 一樣全螢幕打開，沒有網路時也能看帳本和記帳。">
            <button type="button" className="btn" onClick={install.triggerInstall}>
              加到主畫面
            </button>
          </Row>
        )}
        {store.isDemo ? (
          <Row title="示範帳本" hint="移除示範資料，你自己記的會留下。">
            <button
              type="button"
              className="btn"
              onClick={() => {
                store.clearDemoData();
                toast.success('示範資料已移除');
              }}
            >
              移除示範資料
            </button>
          </Row>
        ) : (
          <Row
            title="示範帳本"
            hint={empty ? '用範例持股看看每一頁長什麼樣子。' : '帳本裡有你的紀錄時不能載入，避免混在一起。'}
          >
            <button
              type="button"
              className="btn"
              disabled={!empty}
              onClick={() => {
                if (store.loadDemoData()) toast.success('已載入示範帳本');
              }}
            >
              載入示範帳本
            </button>
          </Row>
        )}
        <Row title="清空帳本" hint="刪除所有交易、淨值、自選股與試算設定，無法復原。">
          <button
            type="button"
            className="btn text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
            onClick={() => setDialog({ kind: 'clear' })}
          >
            清空帳本
          </button>
        </Row>
      </section>

      {dialog?.kind === 'restore' && (
        <ConfirmDialog
          title="用這份備份取代目前的帳本？"
          confirmLabel="取代並還原"
          onConfirm={() => restore(dialog.backup)}
          onClose={close}
        >
          <p>
            備份裡有 {dialog.backup.transactions.length} 筆交易、{dialog.backup.assets.length}{' '}
            筆淨值、{dialog.backup.watchlist.length} 檔自選股
            {dialog.backup.exportedAt && `，下載於 ${dialog.backup.exportedAt.slice(0, 10)}`}。
          </p>
          <p>
            目前的 {store.transactions.length} 筆交易會被換掉{user && '，雲端也會一起換'}
            。還需要的話，請先下載一份備份。
          </p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'upload' && (
        <ConfirmDialog
          title="用這台裝置的帳本取代雲端？"
          confirmLabel="取代雲端"
          danger
          onConfirm={() => void upload()}
          onClose={close}
        >
          <p>
            雲端會變成這台裝置上的 {store.transactions.length}{' '}
            筆交易。只存在雲端的紀錄會被刪除，其他裝置下次同步時也會跟著改。
          </p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'download' && (
        <ConfirmDialog
          title="用雲端的帳本取代這台裝置？"
          confirmLabel="取代這台裝置"
          danger
          onConfirm={() => void download()}
          onClose={close}
        >
          <p>
            這台裝置會變成雲端上的內容
            {unsynced > 0 ? `，還沒上傳的 ${unsynced} 筆異動會消失。` : '。'}
          </p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'clear' && (
        <ConfirmDialog
          title="清空整個帳本？"
          confirmLabel="全部清空"
          danger
          onConfirm={() => void clear()}
          onClose={close}
        >
          <p>
            {store.transactions.length} 筆交易和 {store.assets.length} 筆淨值會被刪除
            {user && '，這台裝置和雲端都會清空'}，無法復原。
          </p>
        </ConfirmDialog>
      )}
      <InstallPromptModal
        open={install.modalOpen}
        onClose={() => install.setModalOpen(false)}
        isIOS={install.isIOS}
        isSafari={install.isSafari}
        isInAppBrowser={install.isInAppBrowser}
        canPromptDirectly={install.canPromptDirectly}
        onDirectPrompt={install.triggerInstall}
      />
    </div>
  );
}

function FxRow() {
  const fxRate = useStockStore((s) => s.fxRate);
  const fxMode = useStockStore((s) => s.fxMode);
  const fxUpdatedAt = useStockStore((s) => s.fxUpdatedAt);
  const setFxMode = useStockStore((s) => s.setFxMode);
  const setFxRate = useStockStore((s) => s.setFxRate);
  const [draft, setDraft] = useState<string | null>(null);

  function commit() {
    const value = Number(draft);
    if (draft != null && value > 0) setFxRate(value);
    setDraft(null);
  }

  return (
    <Row
      title="美元匯率"
      hint={
        fxMode === 'manual'
          ? '使用你填的匯率，不會自動更新。'
          : fxUpdatedAt
            ? `市場匯率，更新於 ${new Date(fxUpdatedAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}。`
            : '還沒取得市場匯率，先用預設值計算。'
      }
    >
      <span className="num font-num text-sm text-slate-600 dark:text-zinc-300">1 美元 =</span>
      {fxMode === 'manual' ? (
        <input
          aria-label="1 美元等於多少新台幣"
          inputMode="decimal"
          value={draft ?? String(fxRate)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
          className="input num w-24 py-1.5 text-right font-num"
        />
      ) : (
        <span className="num font-num text-sm font-bold text-slate-900 dark:text-zinc-100">
          {formatNumber(fxRate, 3)}
        </span>
      )}
      <span className="text-sm text-slate-600 dark:text-zinc-300">元</span>
      <Segment
        value={fxMode}
        options={[
          ['auto', '自動'],
          ['manual', '自己填'],
        ]}
        onChange={setFxMode}
      />
    </Row>
  );
}

function Segment<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segment">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === value}
          onClick={() => onChange(v)}
          className={cn('segment-item', v === value && 'segment-item-on')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Row({
  title,
  hint,
  error,
  children,
}: {
  title: string;
  hint: ReactNode;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{title}</h2>
        <p className="section-hint">{hint}</p>
        {error && (
          <p role="alert" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
