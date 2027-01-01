import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PageHeader } from '@/components/ui/PageHeader';
import { SymbolSearchInput } from '@/components/ui/SymbolSearchInput';
import { Toggle } from '@/components/ui/Toggle';
import { formatNumber } from '@/lib/format';
import { useTwMarket } from '@/lib/hooks/useTwMarket';
import { useToast } from '@/lib/toast';
import { apiClient, apiErrorMessage } from '@/services/api';
import { useAuthStore } from '@/store/useAuthStore';
import { useStockStore, type LinePrefs } from '@/store/useStockStore';

const LINE_FRIEND_URL =
  import.meta.env.VITE_LINE_FRIEND_URL ?? 'https://line.me/R/ti/p/@stockledgery';

type Direction = 'ABOVE' | 'BELOW' | 'PCT_UP' | 'PCT_DOWN';

interface PriceAlert {
  id: string;
  symbol: string;
  direction: Direction;
  threshold: number | string;
  isActive: boolean;
}

const DIRECTIONS: Record<Direction, { label: string; unit: string }> = {
  ABOVE: { label: '漲到', unit: '元' },
  BELOW: { label: '跌到', unit: '元' },
  PCT_UP: { label: '單日上漲', unit: '%' },
  PCT_DOWN: { label: '單日下跌', unit: '%' },
};

const BIND_ERRORS: Record<string, string> = {
  auth_denied: '你取消了 LINE 授權，沒有綁定。',
  state_expired: 'LINE 授權逾時，請再綁定一次。',
  token_exchange_failed: 'LINE 沒有回應，請稍後再試。',
  line_already_bound: '這個 LINE 已經綁在另一個帳號，請先在那個帳號解除。',
};

const errorText = (err: unknown, fallback: string) => apiErrorMessage(err) ?? fallback;

export function LineSettings() {
  const user = useAuthStore((s) => s.user);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const unbindLine = useAuthStore((s) => s.unbindLine);
  const prefs = useStockStore((s) => s.linePrefs);
  const setPrefs = useStockStore((s) => s.setLinePrefs);
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();

  const [webhookDraft, setWebhookDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmUnbind, setConfirmUnbind] = useState(false);

  const remote = useQuery({
    queryKey: ['line-prefs', user?.id],
    queryFn: async () => {
      const data = (await apiClient.get('/line/prefs')).data.data as LinePrefs & {
        webhookUrl?: string | null;
      };
      setPrefs({
        priceAlert: Boolean(data.priceAlert),
        dailySummary: Boolean(data.dailySummary),
        tradeConfirm: Boolean(data.tradeConfirm),
      });
      return { webhookUrl: data.webhookUrl ?? '' };
    },
    enabled: !!user,
  });

  const savedWebhook = remote.data?.webhookUrl ?? '';
  const webhook = webhookDraft ?? savedWebhook;
  const bound = !!user?.lineUserId;
  const hasChannel = bound || savedWebhook !== '';

  // 從 LINE 授權頁回來：顯示結果，並把網址上的參數清掉
  const bindResult = params.get('bound');
  const bindError = params.get('error');
  useEffect(() => {
    if (!bindResult && !bindError) return;
    if (bindError) toast.error(BIND_ERRORS[bindError] ?? 'LINE 綁定沒有成功，請再試一次。');
    else {
      toast.success('LINE 已綁定');
      void refreshProfile().catch(() => {});
    }
    setParams({}, { replace: true });
  }, [bindResult, bindError, refreshProfile, setParams, toast]);

  const run = useCallback(
    async (key: string, action: () => Promise<void>, fallback: string) => {
      setBusy(key);
      try {
        await action();
      } catch (err) {
        toast.error(errorText(err, fallback));
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );

  const bind = () =>
    run(
      'bind',
      async () => {
        const data = (await apiClient.get('/line/oauth/start')).data.data;
        if (data.mock) {
          await refreshProfile();
          toast.success('開發環境：已用測試帳號綁定');
        } else window.location.href = data.authorizeUrl;
      },
      '無法開啟 LINE 授權頁，請稍後再試',
    );

  const unbind = () =>
    run(
      'bind',
      async () => {
        await apiClient.delete('/line/binding');
        unbindLine();
        toast.success('已解除 LINE 綁定');
      },
      '解除綁定沒有成功，請稍後再試',
    );

  const saveWebhook = () =>
    run(
      'webhook',
      async () => {
        const webhookUrl = webhook.trim();
        await apiClient.put('/line/prefs', { webhookUrl });
        qc.setQueryData(['line-prefs', user?.id], { webhookUrl });
        setWebhookDraft(null);
        toast.success(webhookUrl ? '網址已儲存' : '已移除這個管道');
      },
      '網址沒有存到，請稍後再試',
    );

  const sendTest = () =>
    run(
      'test',
      async () => {
        const res = (await apiClient.post('/line/test')).data;
        if (res.success) toast.success('測試訊息已送出');
        else toast.error(res.data?.message ?? '測試訊息沒有送出');
      },
      '測試訊息沒有送出，請稍後再試',
    );

  const sendSummary = () =>
    run(
      'summary',
      async () => {
        await apiClient.post('/line/trigger-daily');
        toast.success('今天的摘要已送出');
      },
      '摘要沒有送出，請稍後再試',
    );

  async function changePref(patch: Partial<LinePrefs>) {
    const before = prefs;
    setPrefs(patch);
    try {
      await apiClient.put('/line/prefs', patch);
    } catch (err) {
      setPrefs(before);
      toast.error(errorText(err, '設定沒有存到，已還原'));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="通知" hint="收盤摘要和到價提醒，送到 LINE、Discord 或 Slack。">
        {hasChannel && (
          <>
            <button type="button" onClick={sendTest} disabled={busy !== null} className="btn">
              {busy === 'test' ? '傳送中…' : '傳測試訊息'}
            </button>
            <button type="button" onClick={sendSummary} disabled={busy !== null} className="btn">
              {busy === 'summary' ? '傳送中…' : '現在寄今天的摘要'}
            </button>
          </>
        )}
      </PageHeader>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="section-title">送到哪裡</h2>
            <p className="section-hint">至少設定一個，兩個都設就兩邊都送</p>
          </div>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">LINE</h3>
              <p className="section-hint">
                {bound ? (
                  `已綁定 ${user?.lineDisplayName ?? '你的 LINE'}。`
                ) : (
                  <>
                    綁定前先
                    <a
                      href={LINE_FRIEND_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-brand hover:underline"
                    >
                      加官方帳號好友
                    </a>
                    ，才收得到訊息。
                  </>
                )}
              </p>
            </div>
            {bound ? (
              <button
                type="button"
                onClick={() => setConfirmUnbind(true)}
                disabled={busy !== null}
                className="btn"
              >
                解除綁定
              </button>
            ) : (
              <button
                type="button"
                onClick={bind}
                disabled={busy !== null}
                className="btn btn-primary"
              >
                {busy === 'bind' ? '開啟中…' : '綁定 LINE'}
              </button>
            )}
          </div>
          <form
            className="px-4 py-4 sm:px-6"
            onSubmit={(e) => {
              e.preventDefault();
              void saveWebhook();
            }}
          >
            <label
              htmlFor="webhook"
              className="text-sm font-semibold text-slate-900 dark:text-zinc-100"
            >
              Discord 或 Slack
            </label>
            <p className="section-hint">
              在 Discord 頻道的「編輯頻道 → 整合 → Webhook」建立網址，貼到這裡。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                id="webhook"
                type="url"
                value={webhook}
                onChange={(e) => setWebhookDraft(e.target.value)}
                placeholder="https://discord.com/api/webhooks/…"
                className="input min-w-0 flex-1 basis-64"
              />
              <button
                type="submit"
                disabled={busy !== null || webhook.trim() === savedWebhook}
                className="btn"
              >
                {busy === 'webhook' ? '儲存中…' : '儲存'}
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="card px-4 py-2 sm:px-6">
        <h2 className="sr-only">要收到哪些通知</h2>
        <div className="divide-y divide-slate-100 dark:divide-zinc-800">
          <Toggle
            label="每日收盤摘要"
            hint="台股收盤後，寄出總市值、當天變化與累計損益。"
            checked={prefs.dailySummary}
            onChange={(v) => void changePref({ dailySummary: v })}
            disabled={!hasChannel}
          />
          <Toggle
            label="到價提醒"
            hint="下面設定的條件成立時通知一次。"
            checked={prefs.priceAlert}
            onChange={(v) => void changePref({ priceAlert: v })}
            disabled={!hasChannel}
          />
          <Toggle
            label="記帳確認"
            hint="新增買進或賣出時，寄一則確認。"
            checked={prefs.tradeConfirm}
            onChange={(v) => void changePref({ tradeConfirm: v })}
            disabled={!hasChannel}
          />
        </div>
      </section>

      <AlertsCard initialSymbol={params.get('symbol') ?? ''} userId={user?.id} />

      {confirmUnbind && (
        <ConfirmDialog
          title="解除 LINE 綁定？"
          confirmLabel="解除綁定"
          onConfirm={() => void unbind()}
          onClose={() => setConfirmUnbind(false)}
        >
          <p>之後不會再收到 LINE 通知，也不能用 LINE 登入這個帳號。隨時可以重新綁定。</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function AlertsCard({ initialSymbol, userId }: { initialSymbol: string; userId?: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const market = useTwMarket();
  const [symbol, setSymbol] = useState(initialSymbol);
  const [direction, setDirection] = useState<Direction>('ABOVE');
  const [threshold, setThreshold] = useState('');
  const [saving, setSaving] = useState(false);

  const key = ['line-alerts', userId];
  const alerts = useQuery({
    queryKey: key,
    queryFn: async () => (await apiClient.get('/line/alerts')).data.data as PriceAlert[],
    enabled: !!userId,
  });

  async function create(e: FormEvent) {
    e.preventDefault();
    const typed = symbol.trim().toUpperCase();
    setSaving(true);
    try {
      await apiClient.post('/line/alerts', {
        symbol: market?.symbolOf(typed) ?? typed,
        direction,
        threshold: Number(threshold),
      });
      setSymbol('');
      setThreshold('');
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      toast.error(errorText(err, '提醒沒有建立，請稍後再試'));
    } finally {
      setSaving(false);
    }
  }

  async function remove(a: PriceAlert) {
    try {
      await apiClient.delete(`/line/alerts/${a.id}`);
      qc.setQueryData<PriceAlert[]>(key, (list) => list?.filter((x) => x.id !== a.id));
    } catch (err) {
      toast.error(errorText(err, '提醒沒有刪除，請稍後再試'));
    }
  }

  let list: ReactNode;
  if (alerts.isError) list = <Note>目前讀不到提醒清單，請稍後再試。</Note>;
  else if (!alerts.data) list = <Note>讀取中…</Note>;
  else if (alerts.data.length === 0) list = <Note>還沒有設定提醒。</Note>;
  else {
    list = (
      <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-zinc-800 dark:border-zinc-800">
        {alerts.data.map((a) => {
          const { label, unit } = DIRECTIONS[a.direction];
          const text = `${label} ${formatNumber(Number(a.threshold))} ${unit}`;
          return (
            <li key={a.id} className="flex items-center gap-3 py-2.5 pl-4 pr-2 text-sm sm:pl-6 sm:pr-4">
              <p className="min-w-0 flex-1 truncate">
                <span className="font-semibold text-slate-900 dark:text-zinc-100">{a.symbol}</span>
                {market?.nameOf(a.symbol) && (
                  <span className="ml-1.5 text-xs text-slate-500 dark:text-zinc-400">
                    {market.nameOf(a.symbol)}
                  </span>
                )}
                <span className="num ml-3 font-num text-slate-700 dark:text-zinc-300">{text}</span>
              </p>
              <span className="shrink-0 text-xs text-slate-500 dark:text-zinc-400">
                {a.isActive ? '等待中' : '已通知過'}
              </span>
              <button
                type="button"
                onClick={() => void remove(a)}
                className="btn-icon"
                aria-label={`刪除提醒 ${a.symbol} ${text}`}
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="section-title">到價提醒</h2>
          <p className="section-hint">每分鐘檢查一次，價格以股票的原幣計算</p>
        </div>
      </div>
      <form onSubmit={create} className="flex flex-wrap items-end gap-2 px-4 pb-5 pt-3 sm:px-6">
        <div className="min-w-0 flex-1 basis-52">
          <p className="label-caps mb-1.5">標的</p>
          <SymbolSearchInput value={symbol} onChange={setSymbol} placeholder="代號或名稱" />
        </div>
        <label>
          <span className="label-caps mb-1.5 block">條件</span>
          <select
            value={direction}
            onChange={(e) => setDirection(e.target.value as Direction)}
            className="input w-auto"
          >
            {Object.entries(DIRECTIONS).map(([v, { label }]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="w-32">
          <span className="label-caps mb-1.5 block">
            {DIRECTIONS[direction].unit === '%' ? '幅度（%）' : '價格'}
          </span>
          <input
            type="number"
            inputMode="decimal"
            step="any"
            min={0}
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            className="input num font-num"
          />
        </label>
        <button
          type="submit"
          disabled={saving || !symbol.trim() || !(Number(threshold) > 0)}
          className="btn btn-primary py-2.5"
        >
          {saving ? '新增中…' : '新增提醒'}
        </button>
      </form>
      {list}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="border-t border-slate-100 px-4 py-4 text-sm text-slate-500 dark:border-zinc-800 dark:text-zinc-400 sm:px-6">
      {children}
    </p>
  );
}
