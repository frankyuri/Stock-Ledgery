import { create } from 'zustand';
import { persist, type PersistStorage } from 'zustand/middleware';
import type {
  AssetSnapshot,
  Holding,
  Resolution,
  Transaction,
} from '@/types/stock';
import { DEFAULT_FIRE_SETTINGS, type FireSettings } from '@/lib/fireAnalytics';
import {
  DEFAULT_REBALANCE_SETTINGS,
  type RebalanceSettings,
} from '@/lib/rebalanceAnalytics';
import { DEFAULT_FX_RATES, type FxRates } from '@/lib/fx';
import {
  findNewOversold,
  recalculateAllRealizedGains,
  reconcileHoldings,
  sortNewestFirst,
  validateTransaction,
  type OversoldEntry,
} from '@/lib/ledger';
import { apiClient } from '@/services/api';
import { useAuthStore } from './useAuthStore';
import {
  BATCH_LIMIT,
  backfillCreatedAt,
  combineSnapshots,
  findMissingInCloud,
  fromCloudAsset,
  isDemoId,
  isServerUuid,
  mergeAssets,
  mergeTransactions,
  needsUpload,
  sameContent,
  sanitizeTransactions,
  toCloudTransaction,
} from './cloudSync';
import { DEMO_PORTFOLIO_SNAPSHOT } from './demoData';

export { computeRealizedForSell, recalculateAllRealizedGains, reconcileHoldings } from '@/lib/ledger';
export { DEMO_PORTFOLIO_SNAPSHOT };

const DEFAULT_WATCHLIST = ['AAPL', 'MSFT', 'NVDA', 'TSLA', '2330.TW'];

export interface LinePrefs {
  priceAlert: boolean;
  dailySummary: boolean;
  tradeConfirm: boolean;
}

/**
 * holdings 不進 persist：它是 transactions 的純函數，存兩份只會讓兩邊
 * 對不起來。rehydrate 完用 onRehydrateStorage 重算一次即可。
 */
type PersistedStockState = Pick<
  StockState,
  | 'selectedSymbol'
  | 'resolution'
  | 'watchlist'
  | 'transactions'
  | 'assets'
  | 'linePrefs'
  | 'fireSettings'
  | 'rebalanceSettings'
  | 'isDemo'
  | 'baseCurrency'
  | 'fxRate'
  | 'fxRates'
  | 'fxMode'
  | 'autoSnapshot'
  | 'fxUpdatedAt'
  | 'ledgerOwner'
  | 'pendingDeletes'
  | 'pendingAssetDeletes'
  | 'replaceCloudOnSync'
  | 'unmergedLocal'
>;

export type AddTransactionResult =
  | { ok: true; realizedGainLoss?: number; synced?: boolean; warning?: string }
  | { ok: false; error: string };

interface StockState {
  selectedSymbol: string;
  resolution: Resolution;
  watchlist: string[];
  /** 由 transactions 自動 reconcile，不要直接 mutate */
  holdings: Holding[];
  transactions: Transaction[];
  assets: AssetSnapshot[];
  linePrefs: LinePrefs;
  fireSettings: FireSettings;
  rebalanceSettings: RebalanceSettings;
  baseCurrency: 'TWD' | 'USD';
  /** USD/TWD，等同 fxRates.USD，保留給只需要美元匯率的畫面 */
  fxRate: number;
  /** 1 單位外幣 = 多少 TWD */
  fxRates: FxRates;
  /** auto：每日抓市場匯率；manual：使用者自訂美元匯率 */
  fxMode: 'auto' | 'manual';
  /** 每天第一次開啟時自動補一筆淨值快照 */
  autoSnapshot: boolean;
  fxUpdatedAt: string | null;
  /** 這份帳本屬於哪個帳號；null = 未登入時建立 */
  ledgerOwner: string | null;
  /** 已在本機刪除、還沒通知雲端的資料列 id */
  pendingDeletes: string[];
  pendingAssetDeletes: string[];
  /** 匯入備份後，下次同步要先用本機內容取代雲端 */
  replaceCloudOnSync: boolean;
  /** 登入前記在本機、雲端沒有的交易，等使用者決定是否併入 */
  unmergedLocal: Transaction[];
  lastSyncError: string | null;
  isSyncing?: boolean;
  isDemo?: boolean;
  setSelectedSymbol: (symbol: string) => void;
  setResolution: (resolution: Resolution) => void;
  setBaseCurrency: (currency: 'TWD' | 'USD') => void;
  /** 手動指定美元匯率，會停止自動更新 */
  setFxRate: (rate: number) => void;
  setFxMode: (mode: 'auto' | 'manual') => void;
  setAutoSnapshot: (enabled: boolean) => void;
  /** 自動抓到的市場匯率；manual 模式不覆蓋美元 */
  applyMarketRates: (rates: FxRates) => void;
  addToWatchlist: (symbol: string) => Promise<void>;
  removeFromWatchlist: (symbol: string) => Promise<void>;
  setFireSettings: (patch: Partial<FireSettings>) => void;
  setRebalanceSettings: (patch: Partial<RebalanceSettings>) => void;
  addTransaction: (
    t: Omit<Transaction, 'id' | 'realizedGainLoss'>,
    options?: { clearDemoFirst?: boolean },
  ) => Promise<AddTransactionResult>;
  addTransactionsBatch: (
    txns: Omit<Transaction, 'id' | 'realizedGainLoss'>[],
  ) => Promise<{ importedCount: number; failedCount: number; errors: string[] }>;
  updateTransaction: (
    id: string,
    patch: Partial<Omit<Transaction, 'id'>>,
  ) => Promise<AddTransactionResult>;
  removeTransaction: (id: string) => Promise<AddTransactionResult>;
  /** 同一天同幣別只保留一筆，重複時覆寫 */
  addAssetSnapshot: (a: Omit<AssetSnapshot, 'id'>) => Promise<void>;
  removeAssetSnapshot: (id: string) => Promise<void>;
  setLinePrefs: (patch: Partial<LinePrefs>) => void;
  /** 完整匯入備份，覆寫所有資料 */
  importBackup: (snapshot: BackupSnapshot) => { imported: number; skipped: number };
  /** 先送出本機未上傳的異動，再拉取雲端並合併 */
  syncFromCloud: () => Promise<boolean>;
  /** 把被雲端拒收的異動重新送一次 */
  retryFailed: () => Promise<boolean>;
  /** 用這台裝置的帳本取代雲端 */
  replaceCloud: () => Promise<boolean>;
  /** 捨棄這台裝置的內容，改用雲端的帳本；下載失敗時本機不變 */
  reloadFromCloud: () => Promise<boolean>;
  /** 處理 unmergedLocal：併入目前帳號，或捨棄 */
  resolveUnmerged: (action: 'merge' | 'discard') => Promise<void>;
  /** 登出時把帳本移出這台裝置；未上傳的異動會保留到同帳號下次登入 */
  detachAccount: () => void;
  /** 載入示範帳本；已有真實紀錄時不動作並回傳 false */
  loadDemoData: () => boolean;
  /** 只移除示範資料，保留自己記的內容 */
  clearDemoData: () => void;
  /** 清空這台裝置上的所有帳本資料 */
  clearAllData: () => void;
}

export interface BackupSnapshot {
  version: number;
  exportedAt: string;
  watchlist: string[];
  transactions: Transaction[];
  assets: AssetSnapshot[];
  linePrefs?: LinePrefs;
  fireSettings?: FireSettings;
  rebalanceSettings?: RebalanceSettings;
  baseCurrency?: 'TWD' | 'USD';
  fxRate?: number;
  fxRates?: FxRates;
  fxMode?: 'auto' | 'manual';
  autoSnapshot?: boolean;
}

function genId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function oversoldMessage(o: OversoldEntry): string {
  return `${o.tradedAt} 賣出 ${o.symbol} ${o.requested} 股，超過當時持有的 ${Math.max(0, Math.round(o.available * 1e6) / 1e6)} 股`;
}

function isCloudActive(): boolean {
  const token = useAuthStore.getState().token;
  return Boolean(token && !token.startsWith('mock-'));
}

function hasDemo(s: { transactions: Transaction[]; assets: AssetSnapshot[] }): boolean {
  return s.transactions.some((t) => isDemoId(t.id)) || s.assets.some((a) => isDemoId(a.id));
}

/** 所有寫入帳本的地方都經過這裡：重算損益、排序、更新持股 */
function ledgerState(transactions: Transaction[]) {
  const next = sortNewestFirst(recalculateAllRealizedGains(transactions));
  return { transactions: next, holdings: reconcileHoldings(next) };
}

/** 雲端明確拒絕（格式錯、賣超）才算失敗；斷線、逾時、429、5xx 都留著重送 */
function rejectionMessage(err: unknown): string | null {
  const res = (err as { response?: { status?: number; data?: { error?: { message?: string } } } })
    ?.response;
  if (!res?.status) return null;
  if (res.status === 401 || res.status === 403 || res.status === 408 || res.status === 429) return null;
  if (res.status >= 500) return null;
  return res.data?.error?.message ?? `雲端拒絕這筆資料（${res.status}）`;
}

interface UnsyncedStash {
  transactions: Transaction[];
  assets: AssetSnapshot[];
  pendingDeletes: string[];
  pendingAssetDeletes: string[];
}

const stashKey = (userId: string) => `stock-ledgery-unsynced:${userId}`;

/** 換帳號或登出時，把還沒上傳的異動另外收好，避免混到別人的帳本 */
function stashUnsynced(userId: string, s: StockState): void {
  const stash: UnsyncedStash = {
    transactions: s.transactions.filter(needsUpload),
    assets: s.assets.filter(needsUpload),
    pendingDeletes: s.pendingDeletes,
    pendingAssetDeletes: s.pendingAssetDeletes,
  };
  const empty =
    stash.transactions.length + stash.assets.length === 0 &&
    stash.pendingDeletes.length + stash.pendingAssetDeletes.length === 0;
  try {
    if (!empty) localStorage.setItem(stashKey(userId), JSON.stringify(stash));
  } catch {
    /* 儲存空間不可用 */
  }
}

function takeStash(userId: string): UnsyncedStash | null {
  try {
    const raw = localStorage.getItem(stashKey(userId));
    if (!raw) return null;
    localStorage.removeItem(stashKey(userId));
    return JSON.parse(raw) as UnsyncedStash;
  } catch {
    return null;
  }
}

let activeSync: Promise<boolean> | null = null;

/** 單筆操作等進行中的同步結束再送，避免兩邊交錯覆蓋 */
async function settleSync(): Promise<boolean> {
  if (!activeSync) return false;
  await activeSync.catch(() => false);
  return true;
}

/** 雲端已存的資料列對應回本機；途中又改過的留著待送，途中被刪掉的排入刪除 */
function linkUploaded(
  s: StockState,
  uploaded: Transaction[],
  serverIds: Map<string, string>,
  rejected: Map<string, string> = new Map(),
): Partial<StockState> {
  const sent = new Map(uploaded.map((t) => [t.id, t]));
  const present = new Set(s.transactions.map((t) => t.id));
  const orphaned = [...serverIds].filter(([id]) => sent.has(id) && !present.has(id));
  return {
    transactions: s.transactions.map((t) => {
      const original = sent.get(t.id);
      if (!original) return t;
      const unchanged = sameContent(t, original);
      const serverId = serverIds.get(t.id);
      if (serverId) {
        return { ...t, serverId, syncState: unchanged ? undefined : 'pending', syncError: undefined };
      }
      const message = rejected.get(t.id);
      return message && unchanged ? { ...t, syncState: 'failed' as const, syncError: message } : t;
    }),
    pendingDeletes: [...s.pendingDeletes, ...orphaned.map(([, serverId]) => serverId)],
  };
}

const STORAGE_KEY = 'stock-ledgery-store';

const DEFAULT_LINE_PREFS: LinePrefs = {
  priceAlert: true,
  dailySummary: true,
  tradeConfirm: true,
};

const DEFAULT_PERSISTED_STATE: PersistedStockState = {
  selectedSymbol: 'AAPL',
  resolution: '1D',
  watchlist: DEFAULT_WATCHLIST,
  transactions: [],
  assets: [],
  linePrefs: DEFAULT_LINE_PREFS,
  fireSettings: DEFAULT_FIRE_SETTINGS,
  rebalanceSettings: DEFAULT_REBALANCE_SETTINGS,
  isDemo: false,
  baseCurrency: 'TWD',
  fxRate: DEFAULT_FX_RATES.USD,
  fxRates: DEFAULT_FX_RATES,
  fxMode: 'auto',
  autoSnapshot: true,
  fxUpdatedAt: null,
  ledgerOwner: null,
  pendingDeletes: [],
  pendingAssetDeletes: [],
  replaceCloudOnSync: false,
  unmergedLocal: [],
};

const STORAGE_VERSION = 6;

const safeStorage: PersistStorage<PersistedStockState> = {
  getItem: (name) => {
    try {
      const raw = localStorage.getItem(name);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      localStorage.setItem(name, JSON.stringify(value));
    } catch {
      /* quota / disabled */
    }
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name);
    } catch {
      /* noop */
    }
  },
};

export const useStockStore = create<StockState>()(
  persist<StockState, [], [], PersistedStockState>(
    (set, get): StockState => ({
      selectedSymbol: 'AAPL',
      resolution: '1D',
      watchlist: DEFAULT_WATCHLIST,
      holdings: [],
      transactions: [],
      assets: [],
      linePrefs: DEFAULT_LINE_PREFS,
      fireSettings: DEFAULT_FIRE_SETTINGS,
      rebalanceSettings: DEFAULT_REBALANCE_SETTINGS,
      isDemo: false,
      baseCurrency: 'TWD',
      fxRate: DEFAULT_FX_RATES.USD,
      fxRates: DEFAULT_FX_RATES,
      fxMode: 'auto',
      autoSnapshot: true,
      fxUpdatedAt: null,
      ledgerOwner: null,
      pendingDeletes: [],
      pendingAssetDeletes: [],
      replaceCloudOnSync: false,
      unmergedLocal: [],
      lastSyncError: null,
      setSelectedSymbol: (symbol) => set({ selectedSymbol: symbol }),
      setResolution: (resolution) => set({ resolution }),
      setBaseCurrency: (baseCurrency) => set({ baseCurrency }),
      setFxRate: (fxRate) =>
        set((s) => ({ fxRate, fxRates: { ...s.fxRates, USD: fxRate }, fxMode: 'manual' })),
      // 切回自動時清掉更新時間，useFxSync 會立刻重抓
      setAutoSnapshot: (autoSnapshot) => set({ autoSnapshot }),

      setFxMode: (fxMode) => set({ fxMode, ...(fxMode === 'auto' ? { fxUpdatedAt: null } : {}) }),
      applyMarketRates: (rates) =>
        set((s) => {
          const fxRates = { ...s.fxRates, ...rates };
          if (s.fxMode === 'manual') fxRates.USD = s.fxRate;
          return { fxRates, fxRate: fxRates.USD, fxUpdatedAt: new Date().toISOString() };
        }),
      setFireSettings: (patch) =>
        set((s) => ({ fireSettings: { ...s.fireSettings, ...patch } })),
      setRebalanceSettings: (patch) =>
        set((s) => ({
          rebalanceSettings: { ...s.rebalanceSettings, ...patch },
        })),
      addToWatchlist: async (symbol) => {
        const norm = symbol.trim().toUpperCase();
        set((s) => ({
          watchlist: s.watchlist.includes(norm) ? s.watchlist : [...s.watchlist, norm],
        }));
        const token = useAuthStore.getState().token;
        if (token && !token.startsWith('mock-')) {
          try {
            await apiClient.post('/watchlist', { symbol: norm });
          } catch {}
        }
      },
      removeFromWatchlist: async (symbol) => {
        const norm = symbol.trim().toUpperCase();
        set((s) => ({
          watchlist: s.watchlist.filter((x) => x !== norm),
        }));
        const token = useAuthStore.getState().token;
        if (token && !token.startsWith('mock-')) {
          try {
            await apiClient.delete(`/watchlist/${norm}`);
          } catch {}
        }
      },
      addTransaction: async (input, options) => {
        const state = get();
        const t = { ...input, symbol: input.symbol.trim().toUpperCase() };
        const check = validateTransaction(t);
        if (!check.ok) return check;

        const baseTxns = options?.clearDemoFirst
          ? state.transactions.filter((x) => !isDemoId(x.id))
          : state.transactions;
        const cloud = isCloudActive();
        const full: Transaction = {
          ...t,
          id: genId(),
          createdAt: new Date().toISOString(),
          ...(cloud ? { syncState: 'pending' as const } : {}),
        };
        const oversold = findNewOversold(baseTxns, [full, ...baseTxns]);
        if (oversold.length > 0) return { ok: false, error: oversoldMessage(oversold[0]) };

        const assets = options?.clearDemoFirst
          ? state.assets.filter((a) => !isDemoId(a.id))
          : state.assets;
        const next = ledgerState([full, ...baseTxns]);
        set({ ...next, assets, isDemo: hasDemo({ transactions: next.transactions, assets }) });
        const realizedGainLoss = next.transactions.find((x) => x.id === full.id)?.realizedGainLoss;
        if (!cloud) return { ok: true, realizedGainLoss, synced: false };

        if (await settleSync()) {
          const current = get().transactions.find((x) => x.id === full.id);
          if (current?.serverId && !current.syncState) {
            return { ok: true, realizedGainLoss, synced: true };
          }
        }
        try {
          const res = await apiClient.post('/transactions', toCloudTransaction(full));
          const saved = res.data?.data?.transaction;
          if (!saved?.id) throw new Error('雲端回應格式不符');
          set((s) => linkUploaded(s, [full], new Map([[full.id, saved.id]])));
          return { ok: true, realizedGainLoss, synced: true };
        } catch (err) {
          const rejected = rejectionMessage(err);
          if (rejected) {
            set((s) => ledgerState(s.transactions.filter((x) => x.id !== full.id)));
            return { ok: false, error: rejected };
          }
          return {
            ok: true,
            realizedGainLoss,
            synced: false,
            warning: '目前連不上雲端，這筆已存在本機，恢復連線後會自動上傳',
          };
        }
      },
      addTransactionsBatch: async (items) => {
        const errors: string[] = [];
        const cloud = isCloudActive();
        const now = Date.now();
        const accepted: Transaction[] = [];

        items.forEach((item, i) => {
          const t = { ...item, symbol: (item.symbol ?? '').trim().toUpperCase(), fee: item.fee || 0 };
          const check = validateTransaction(t);
          if (!check.ok) {
            errors.push(`第 ${i + 1} 筆（${t.symbol || '無代號'}）：${check.error}`);
            return;
          }
          accepted.push({
            ...t,
            id: genId(),
            // 逐筆遞增，保住檔案裡同一天的先後
            createdAt: new Date(now + i).toISOString(),
            ...(cloud ? { syncState: 'pending' as const } : {}),
          });
        });

        const existing = get().transactions;
        // 賣超的賣出逐筆剔除，直到剩下的都成立
        let valid = accepted;
        for (;;) {
          const bad = findNewOversold(existing, [...valid, ...existing]);
          const ids = new Set(valid.map((t) => t.id));
          const mine = bad.filter((o) => ids.has(o.id));
          if (mine.length === 0) break;
          const first = mine[0];
          errors.push(oversoldMessage(first));
          valid = valid.filter((t) => t.id !== first.id);
        }

        if (valid.length > 0) {
          const next = ledgerState([...valid, ...existing]);
          set({ ...next, isDemo: hasDemo({ transactions: next.transactions, assets: get().assets }) });
          if (cloud) await get().syncFromCloud();
        }

        const after = new Map(get().transactions.map((t) => [t.id, t]));
        const rejected = valid.filter((t) => after.get(t.id)?.syncState === 'failed');
        for (const t of rejected) {
          errors.push(`${t.tradedAt} ${t.symbol}：${after.get(t.id)?.syncError ?? '雲端拒收'}（仍保留在本機）`);
        }
        return {
          importedCount: valid.length,
          failedCount: items.length - valid.length,
          errors,
        };
      },
      updateTransaction: async (id, patch) => {
        const state = get();
        const existing = state.transactions.find((t) => t.id === id);
        if (!existing) return { ok: false, error: '找不到指定交易紀錄' };
        const cloud = isCloudActive();
        const updated: Transaction = {
          ...existing,
          ...patch,
          id,
          symbol: (patch.symbol ?? existing.symbol).trim().toUpperCase(),
          syncState: cloud || existing.serverId ? 'pending' : undefined,
          syncError: undefined,
        };
        const check = validateTransaction(updated);
        if (!check.ok) return check;
        const candidate = state.transactions.map((t) => (t.id === id ? updated : t));
        const oversold = findNewOversold(state.transactions, candidate);
        if (oversold.length > 0) return { ok: false, error: oversoldMessage(oversold[0]) };

        set(ledgerState(candidate));
        const realizedGainLoss = get().transactions.find((t) => t.id === id)?.realizedGainLoss;
        if (!cloud || isDemoId(id)) return { ok: true, realizedGainLoss, synced: false };
        await settleSync();
        const current = get().transactions.find((t) => t.id === id);
        if (!current?.serverId) {
          await get().syncFromCloud();
          const after = get().transactions.find((t) => t.id === id);
          return after?.syncState === 'failed'
            ? { ok: true, realizedGainLoss, synced: false, warning: `雲端沒有收下：${after.syncError}` }
            : { ok: true, realizedGainLoss, synced: Boolean(after?.serverId && !after.syncState) };
        }

        try {
          const { clientId: _clientId, ...body } = toCloudTransaction(updated);
          await apiClient.put(`/transactions/${current.serverId}`, body);
          set((s) => linkUploaded(s, [updated], new Map([[id, current.serverId!]])));
          return { ok: true, realizedGainLoss, synced: true };
        } catch (err) {
          const rejected = rejectionMessage(err);
          if (rejected) {
            set((s) => ledgerState(s.transactions.map((t) => (t.id === id ? existing : t))));
            return { ok: false, error: rejected };
          }
          return {
            ok: true,
            realizedGainLoss,
            synced: false,
            warning: '目前連不上雲端，修改已存在本機，恢復連線後會自動上傳',
          };
        }
      },
      removeTransaction: async (id) => {
        const state = get();
        const target = state.transactions.find((t) => t.id === id);
        if (!target) return { ok: false, error: '找不到指定交易紀錄' };
        const rest = state.transactions.filter((t) => t.id !== id);
        const oversold = findNewOversold(state.transactions, rest);
        if (oversold.length > 0) {
          return {
            ok: false,
            error: `刪除後會變成賣超：${oversoldMessage(oversold[0])}。請先刪除或修改該筆賣出`,
          };
        }
        set({
          ...ledgerState(rest),
          isDemo: hasDemo({ transactions: rest, assets: state.assets }),
          pendingDeletes: target.serverId
            ? [...state.pendingDeletes, target.serverId]
            : state.pendingDeletes,
        });
        if (!isCloudActive() || isDemoId(id)) return { ok: true, synced: false };
        const waited = await settleSync();
        if (!target.serverId) {
          // 上傳到一半才刪：雲端那筆已排入待刪，再同步一次清掉
          if (waited && get().pendingDeletes.length > 0) await get().syncFromCloud();
          return { ok: true, synced: get().pendingDeletes.length === 0 };
        }
        if (waited && !get().pendingDeletes.includes(target.serverId)) return { ok: true, synced: true };
        try {
          await apiClient.delete(`/transactions/${target.serverId}`);
          set((s) => ({ pendingDeletes: s.pendingDeletes.filter((x) => x !== target.serverId) }));
          return { ok: true, synced: true };
        } catch (err) {
          const status = (err as { response?: { status?: number } })?.response?.status;
          if (status === 404) {
            set((s) => ({ pendingDeletes: s.pendingDeletes.filter((x) => x !== target.serverId) }));
            return { ok: true, synced: true };
          }
          const rejected = rejectionMessage(err);
          if (rejected) {
            set((s) => ({
              ...ledgerState([target, ...s.transactions]),
              pendingDeletes: s.pendingDeletes.filter((x) => x !== target.serverId),
            }));
            return { ok: false, error: rejected };
          }
          return {
            ok: true,
            synced: false,
            warning: '目前連不上雲端，恢復連線後會自動從雲端刪除',
          };
        }
      },
      addAssetSnapshot: async (a) => {
        const cloud = isCloudActive();
        const same = get().assets.find((x) => x.date === a.date && x.currency === a.currency);
        const item: AssetSnapshot = {
          ...a,
          id: same?.id ?? genId(),
          serverId: same?.serverId,
          syncState: cloud || same?.serverId ? 'pending' : undefined,
        };
        set((s) => {
          const assets = [
            ...s.assets.filter((x) => !(x.date === a.date && x.currency === a.currency)),
            item,
          ].sort((x, y) => x.date.localeCompare(y.date));
          return { assets, isDemo: hasDemo({ transactions: s.transactions, assets }) };
        });
        if (cloud) await get().syncFromCloud();
      },
      removeAssetSnapshot: async (id) => {
        const target = get().assets.find((a) => a.id === id);
        if (!target) return;
        set((s) => {
          const assets = s.assets.filter((a) => a.id !== id);
          return {
            assets,
            isDemo: hasDemo({ transactions: s.transactions, assets }),
            pendingAssetDeletes: target.serverId
              ? [...s.pendingAssetDeletes, target.serverId]
              : s.pendingAssetDeletes,
          };
        });
        if (target.serverId && isCloudActive()) await get().syncFromCloud();
      },
      setLinePrefs: (patch: Partial<LinePrefs>) =>
        set((s) => ({ linePrefs: { ...s.linePrefs, ...patch } })),
      importBackup: (snapshot) => {
        const { valid, skipped } = sanitizeTransactions(snapshot.transactions);
        const next = ledgerState(backfillCreatedAt(sortNewestFirst(valid)));
        const assets = (snapshot.assets ?? []).map(
          ({ serverId: _s, syncState: _st, syncError: _e, ...a }) => ({ ...a, id: a.id || genId() }),
        );
        set((s) => ({
          ...next,
          watchlist: snapshot.watchlist?.length ? snapshot.watchlist : s.watchlist,
          assets,
          linePrefs: snapshot.linePrefs ?? s.linePrefs,
          fireSettings: snapshot.fireSettings ?? s.fireSettings,
          rebalanceSettings: snapshot.rebalanceSettings ?? s.rebalanceSettings,
          baseCurrency: snapshot.baseCurrency ?? s.baseCurrency,
          fxRate: snapshot.fxRate ?? s.fxRate,
          fxRates: snapshot.fxRates ?? { ...s.fxRates, USD: snapshot.fxRate ?? s.fxRate },
          fxMode: snapshot.fxMode ?? s.fxMode,
          autoSnapshot: snapshot.autoSnapshot ?? s.autoSnapshot,
          isDemo: hasDemo({ transactions: next.transactions, assets }),
          unmergedLocal: [],
          pendingDeletes: [],
          pendingAssetDeletes: [],
          // 已登入時，匯入的意思是「以這份為準」，雲端也要一起換掉
          replaceCloudOnSync: isCloudActive(),
        }));
        if (isCloudActive()) void get().syncFromCloud();
        return { imported: valid.length, skipped };
      },
      loadDemoData: () => {
        const s = get();
        const hasReal =
          s.transactions.some((t) => !isDemoId(t.id)) || s.assets.some((a) => !isDemoId(a.id));
        if (hasReal) return false;
        const demo = DEMO_PORTFOLIO_SNAPSHOT;
        set({
          ...ledgerState(backfillCreatedAt(demo.transactions)),
          watchlist: demo.watchlist,
          assets: demo.assets,
          fireSettings: demo.fireSettings ?? DEFAULT_FIRE_SETTINGS,
          rebalanceSettings: demo.rebalanceSettings ?? DEFAULT_REBALANCE_SETTINGS,
          isDemo: true,
        });
        return true;
      },
      clearDemoData: () =>
        set((s) => {
          const transactions = s.transactions.filter((t) => !isDemoId(t.id));
          const assets = s.assets.filter((a) => !isDemoId(a.id));
          return {
            ...ledgerState(transactions),
            assets,
            isDemo: false,
            ...(transactions.length + assets.length === 0
              ? {
                  watchlist: DEFAULT_WATCHLIST,
                  fireSettings: DEFAULT_FIRE_SETTINGS,
                  rebalanceSettings: DEFAULT_REBALANCE_SETTINGS,
                }
              : {}),
          };
        }),
      clearAllData: () =>
        set({
          watchlist: DEFAULT_WATCHLIST,
          transactions: [],
          assets: [],
          fireSettings: DEFAULT_FIRE_SETTINGS,
          rebalanceSettings: DEFAULT_REBALANCE_SETTINGS,
          holdings: [],
          isDemo: false,
          pendingDeletes: [],
          pendingAssetDeletes: [],
          replaceCloudOnSync: false,
          unmergedLocal: [],
          lastSyncError: null,
        }),
      detachAccount: () => {
        const s = get();
        // 從沒同步過的帳本（ledgerOwner 為 null）是這台裝置自己的，不能跟著登出刪掉
        if (!s.ledgerOwner) return;
        stashUnsynced(s.ledgerOwner, s);
        get().clearAllData();
        set({ ledgerOwner: null });
      },
      resolveUnmerged: async (action) => {
        const pending = get().unmergedLocal;
        if (action === 'merge' && pending.length > 0) {
          const existing = get().transactions;
          set(
            ledgerState([
              ...pending.map((t) => ({ ...t, serverId: undefined, syncState: 'pending' as const })),
              ...existing,
            ]),
          );
        }
        set({ unmergedLocal: [] });
        if (action === 'merge') await get().syncFromCloud();
      },
      syncFromCloud: () => {
        if (activeSync) return activeSync;
        activeSync = runSync(set, get).finally(() => {
          activeSync = null;
        });
        return activeSync;
      },
      retryFailed: () => {
        const reset = <T extends { syncState?: string }>(x: T) =>
          x.syncState === 'failed' ? { ...x, syncState: 'pending' as const, syncError: undefined } : x;
        set((s) => ({ transactions: s.transactions.map(reset), assets: s.assets.map(reset) }));
        return get().syncFromCloud();
      },
      replaceCloud: async () => {
        await settleSync();
        set({ replaceCloudOnSync: true });
        return get().syncFromCloud();
      },
      reloadFromCloud: async () => {
        const userId = useAuthStore.getState().user?.id;
        if (!isCloudActive() || !userId) return false;
        await settleSync();
        try {
          const res = await apiClient.get('/backup/export');
          const cloud = res.data?.data;
          if (!Array.isArray(cloud?.transactions)) throw new Error('雲端回應格式不符');
          set({
            ...ledgerState(mergeTransactions([], cloud.transactions)),
            assets: mergeAssets([], Array.isArray(cloud.assets) ? cloud.assets : []),
            ...(cloud.watchlist?.length ? { watchlist: cloud.watchlist } : {}),
            ...(cloud.linePrefs ? { linePrefs: cloud.linePrefs } : {}),
            ledgerOwner: userId,
            isDemo: false,
            pendingDeletes: [],
            pendingAssetDeletes: [],
            unmergedLocal: [],
            replaceCloudOnSync: false,
            lastSyncError: null,
          });
          return true;
        } catch (err) {
          set({ lastSyncError: rejectionMessage(err) ?? '連不上雲端，這台裝置的內容沒有變動' });
          return false;
        }
      },
    }),
    {
      name: STORAGE_KEY,
      version: STORAGE_VERSION,
      storage: safeStorage,
      partialize: (state) => ({
        selectedSymbol: state.selectedSymbol,
        resolution: state.resolution,
        watchlist: state.watchlist,
        transactions: state.transactions,
        assets: state.assets,
        linePrefs: state.linePrefs,
        fireSettings: state.fireSettings,
        rebalanceSettings: state.rebalanceSettings,
        isDemo: state.isDemo,
        baseCurrency: state.baseCurrency,
        fxRate: state.fxRate,
        fxRates: state.fxRates,
        fxMode: state.fxMode,
        autoSnapshot: state.autoSnapshot,
        fxUpdatedAt: state.fxUpdatedAt,
        ledgerOwner: state.ledgerOwner,
        pendingDeletes: state.pendingDeletes,
        pendingAssetDeletes: state.pendingAssetDeletes,
        replaceCloudOnSync: state.replaceCloudOnSync,
        unmergedLocal: state.unmergedLocal,
      }),
      migrate: (persistedState, version): PersistedStockState => {
        const state = (persistedState ?? {}) as Partial<PersistedStockState> & {
          holdings?: Holding[];
        };
        if (version < 4) {
          // v3 以前：可能只有 holdings 沒有 transactions，要把 holdings 反推成 BUY 交易
          const txns = state.transactions ?? [];
          const oldHoldings = state.holdings ?? [];
          let nextTxns = txns;
          if (txns.length === 0 && oldHoldings.length > 0) {
            const today = new Date().toISOString().slice(0, 10);
            nextTxns = oldHoldings.map((h) => ({
              id: genId(),
              type: 'BUY' as const,
              symbol: h.symbol,
              shares: h.shares,
              price: h.avgCost,
              fee: 0,
              tradedAt: today,
              note: '初始部位（資料升級自動建立）',
            }));
          }
          return {
            ...DEFAULT_PERSISTED_STATE,
            ...state,
            transactions: nextTxns,
            linePrefs: state.linePrefs ?? DEFAULT_LINE_PREFS,
            fireSettings: state.fireSettings ?? DEFAULT_FIRE_SETTINGS,
            rebalanceSettings:
              state.rebalanceSettings ?? DEFAULT_REBALANCE_SETTINGS,
          };
        }
        // v5 → v6：補上建立時間與雲端 id；自訂過的匯率視為手動模式
        const fxRate = state.fxRate ?? DEFAULT_FX_RATES.USD;
        const upgraded = backfillCreatedAt(state.transactions ?? []).map((t) =>
          !t.serverId && isServerUuid(t.id) ? { ...t, serverId: t.id } : t,
        );
        return {
          ...DEFAULT_PERSISTED_STATE,
          ...state,
          transactions: upgraded,
          assets: (state.assets ?? []).map((a) =>
            !a.serverId && isServerUuid(a.id) ? { ...a, serverId: a.id } : a,
          ),
          fxRate,
          fxRates: { ...DEFAULT_FX_RATES, USD: fxRate },
          fxMode: fxRate === DEFAULT_FX_RATES.USD ? 'auto' : 'manual',
          ledgerOwner:
            upgraded.some((t) => t.serverId) ? (useAuthStore.getState().user?.id ?? null) : null,
          linePrefs: state.linePrefs ?? DEFAULT_LINE_PREFS,
          fireSettings: state.fireSettings ?? DEFAULT_FIRE_SETTINGS,
          rebalanceSettings:
            state.rebalanceSettings ?? DEFAULT_REBALANCE_SETTINGS,
        };
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          const next = ledgerState(state.transactions);
          state.transactions = next.transactions;
          state.holdings = next.holdings;
          state.isDemo = hasDemo(state);
        }
      },
    },
  ),
);

type SetState = (
  partial: Partial<StockState> | ((s: StockState) => Partial<StockState>),
) => void;

/** 送出本機未上傳的異動。遇到斷線直接丟出，讓這輪同步停下來、資料原封不動 */
async function pushLocalChanges(set: SetState, get: () => StockState): Promise<string | null> {
  let notice: string | null = null;
  for (const serverId of get().pendingDeletes) {
    try {
      await apiClient.delete(`/transactions/${serverId}`);
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      // 404 = 別處已刪；422 = 雲端不允許刪（會賣超），兩者都不再重試
      if (status !== 404) {
        const rejected = rejectionMessage(err);
        if (!rejected) throw err;
        notice = `有一筆刪除雲端沒有接受，已還原：${rejected}`;
      }
    }
    set((s) => ({ pendingDeletes: s.pendingDeletes.filter((x) => x !== serverId) }));
  }
  for (const serverId of get().pendingAssetDeletes) {
    await apiClient.delete(`/assets/${serverId}`);
    set((s) => ({ pendingAssetDeletes: s.pendingAssetDeletes.filter((x) => x !== serverId) }));
  }

  const markFailed = (id: string, message: string) =>
    set((s) => ({
      transactions: s.transactions.map((t) =>
        t.id === id ? { ...t, syncState: 'failed' as const, syncError: message } : t,
      ),
    }));

  const edited = get().transactions.filter((t) => t.serverId && t.syncState === 'pending');
  for (const t of edited) {
    try {
      const { clientId: _clientId, ...body } = toCloudTransaction(t);
      await apiClient.put(`/transactions/${t.serverId}`, body);
      set((s) => linkUploaded(s, [t], new Map([[t.id, t.serverId!]])));
    } catch (err) {
      const rejected = rejectionMessage(err);
      if (!rejected) throw err;
      markFailed(t.id, rejected);
    }
  }

  // 由舊到新送，後端才能逐筆檢查賣超並保住同日先後
  const created = get()
    .transactions.filter((t) => !t.serverId && !isDemoId(t.id) && t.syncState !== 'failed')
    .reverse();
  for (let i = 0; i < created.length; i += BATCH_LIMIT) {
    const chunk = created.slice(i, i + BATCH_LIMIT);
    const res = await apiClient.post('/transactions/batch', { items: chunk.map(toCloudTransaction) });
    const data = res.data?.data ?? {};
    const serverIds = new Map<string, string>(
      (data.transactions ?? [])
        .filter((t: { clientId?: string | null }) => t.clientId)
        .map((t: { clientId: string; id: string }) => [t.clientId, t.id]),
    );
    const rejected = new Map<string, string>(
      (data.rejected ?? []).map((r: { index: number; message: string }) => [chunk[r.index]?.id, r.message]),
    );
    set((s) => linkUploaded(s, chunk, serverIds, rejected));
  }

  for (const a of combineSnapshots(get().assets.filter(needsUpload))) {
    try {
      const res = await apiClient.post('/assets', {
        date: a.date,
        currency: a.currency,
        cash: a.cash,
        securities: a.securities,
        other: a.other,
        note: a.note || null,
      });
      const saved = res.data?.data;
      if (!saved?.id) continue;
      set((s) => ({
        assets: [
          ...s.assets.filter((x) => !(x.date === a.date && x.currency === a.currency)),
          fromCloudAsset(saved, a.id),
        ].sort((x, y) => x.date.localeCompare(y.date)),
      }));
    } catch (err) {
      const rejected = rejectionMessage(err);
      if (!rejected) throw err;
      set((s) => ({
        assets: s.assets.map((x) =>
          x.id === a.id ? { ...x, syncState: 'failed' as const, syncError: rejected } : x,
        ),
      }));
    }
  }
  return notice;
}

async function runSync(set: SetState, get: () => StockState): Promise<boolean> {
  const userId = useAuthStore.getState().user?.id;
  if (!isCloudActive() || !userId) return false;
  set({ isSyncing: true });
  let notice: string | null = null;
  try {
    // 這台裝置上是別人的帳本：先收好對方未上傳的部分，再換成目前帳號
    const owner = get().ledgerOwner;
    if (owner && owner !== userId) get().detachAccount();

    if (get().ledgerOwner !== userId && get().replaceCloudOnSync) {
      // 已明確選擇以這台裝置為準，不可以走下面「先收起本機內容」的流程，否則會拿空帳本蓋掉雲端
      set({ ledgerOwner: userId, unmergedLocal: [] });
    } else if (get().ledgerOwner !== userId) {
      const res = await apiClient.get('/backup/export');
      const cloud = res.data?.data;
      if (!cloud) throw new Error('雲端回應格式不符');
      const cloudTxns = Array.isArray(cloud.transactions) ? cloud.transactions : [];
      const local = get().transactions.filter((t) => !isDemoId(t.id));
      const stash = takeStash(userId);
      const cloudIsEmpty = cloudTxns.length === 0 && !(cloud.assets?.length > 0);

      // 雲端是空的：登入前的紀錄直接成為這個帳號的帳本
      // 雲端有資料：內容不同的本機紀錄先放一旁，讓使用者決定要不要併入
      const keep = cloudIsEmpty ? local : [];
      const missing = cloudIsEmpty ? [] : findMissingInCloud(local, cloudTxns);
      const assets = cloudIsEmpty ? get().assets.filter((a) => !isDemoId(a.id)) : [];
      const keepDemo = cloudIsEmpty && local.length === 0 && get().isDemo && !stash;
      set({
        ledgerOwner: userId,
        unmergedLocal: missing,
        ...(keepDemo
          ? {}
          : {
              ...ledgerState([...(stash?.transactions ?? []), ...keep]),
              assets: [...(stash?.assets ?? []), ...assets],
              pendingDeletes: stash?.pendingDeletes ?? [],
              pendingAssetDeletes: stash?.pendingAssetDeletes ?? [],
              isDemo: false,
            }),
      });
    }

    if (get().replaceCloudOnSync) {
      const s = get();
      await apiClient.post('/backup/import', {
        version: STORAGE_VERSION,
        watchlist: s.watchlist,
        transactions: [...s.transactions]
          .reverse()
          .filter((t) => !isDemoId(t.id))
          .map((t) => ({ ...toCloudTransaction(t), createdAt: t.createdAt })),
        assets: combineSnapshots(s.assets.filter((a) => !isDemoId(a.id))),
        linePrefs: s.linePrefs,
      });
      set((cur) => ({
        replaceCloudOnSync: false,
        pendingDeletes: [],
        pendingAssetDeletes: [],
        // 雲端整份重建，舊的對應關係全部作廢，由下面的合併重新配對
        transactions: cur.transactions.map((t) => ({ ...t, serverId: undefined, syncState: undefined })),
        assets: cur.assets.map((a) => ({ ...a, serverId: undefined, syncState: undefined })),
      }));
    } else {
      notice = await pushLocalChanges(set, get);
    }

    const res = await apiClient.get('/backup/export');
    const cloud = res.data?.data;
    if (!cloud) throw new Error('雲端回應格式不符');
    const s = get();
    const cloudTxns = Array.isArray(cloud.transactions) ? cloud.transactions : [];
    const cloudAssets = Array.isArray(cloud.assets) ? cloud.assets : [];
    const demoOnly = s.isDemo && cloudTxns.length === 0 && cloudAssets.length === 0;
    set({
      ...(demoOnly
        ? {}
        : {
            ...ledgerState(mergeTransactions(s.transactions, cloudTxns, s.pendingDeletes)),
            assets: mergeAssets(s.assets, cloudAssets, s.pendingAssetDeletes),
            isDemo: false,
          }),
      ...(Array.isArray(cloud.watchlist) && cloud.watchlist.length > 0
        ? { watchlist: cloud.watchlist }
        : {}),
      ...(cloud.linePrefs ? { linePrefs: cloud.linePrefs } : {}),
      lastSyncError: notice,
    });
    return true;
  } catch (err) {
    const message = rejectionMessage(err) ?? '連不上雲端，異動保留在本機，稍後自動重試';
    set({ lastSyncError: message });
    console.warn('[Cloud sync]', err);
    return false;
  } finally {
    set({ isSyncing: false });
  }
}

/** 還沒安全存到雲端的筆數；未登入時為 0 */
export function countUnsynced(
  s: Pick<StockState, 'transactions' | 'assets' | 'pendingDeletes' | 'pendingAssetDeletes'>,
): number {
  return (
    s.transactions.filter(needsUpload).length +
    s.assets.filter(needsUpload).length +
    s.pendingDeletes.length +
    s.pendingAssetDeletes.length
  );
}

/** 給匯出備份用 */
export function buildBackupSnapshot(): BackupSnapshot {
  const s = useStockStore.getState();
  return {
    version: STORAGE_VERSION,
    exportedAt: new Date().toISOString(),
    watchlist: s.watchlist,
    transactions: s.transactions,
    assets: s.assets,
    linePrefs: s.linePrefs,
    fireSettings: s.fireSettings,
    rebalanceSettings: s.rebalanceSettings,
    baseCurrency: s.baseCurrency,
    fxRate: s.fxRate,
    fxRates: s.fxRates,
    fxMode: s.fxMode,
    autoSnapshot: s.autoSnapshot,
  };
}
