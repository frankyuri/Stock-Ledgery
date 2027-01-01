import type { AssetSnapshot, Transaction } from '@/types/stock';
import { isValidISODate } from '@/lib/ledger';

/** 雲端同步的純函式：格式轉換、合併、去重。網路呼叫在 useStockStore。 */

export const DEMO_ID_PREFIX = 'demo-';
export const AUTO_SNAPSHOT_NOTE = '每日自動記錄';
/** 每批上傳筆數；後端 /transactions/batch 最多收 2000 筆 */
export const BATCH_LIMIT = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isDemoId(id: string): boolean {
  return id.startsWith(DEMO_ID_PREFIX);
}

/** v5 以前已上雲的交易直接拿資料庫 UUID 當 id，本機建立的則不是 UUID */
export function isServerUuid(id: string): boolean {
  return UUID.test(id);
}

interface CloudTransaction {
  id: string;
  clientId?: string | null;
  symbol: string;
  type: Transaction['type'];
  shares: number | string;
  price: number | string;
  fee?: number | string | null;
  tax?: number | string | null;
  fxRate?: number | string | null;
  account?: string | null;
  tradedAt: string;
  note?: string | null;
  createdAt?: string | null;
  realizedGainLoss?: number | string | null;
}

interface CloudAsset {
  id: string;
  date: string;
  currency: string;
  cash: number | string;
  securities: number | string;
  other: number | string;
  note?: string | null;
}

export function fromCloudTransaction(c: CloudTransaction, localId?: string): Transaction {
  return {
    id: localId ?? c.clientId ?? c.id,
    serverId: c.id,
    symbol: c.symbol,
    type: c.type,
    shares: Number(c.shares),
    price: Number(c.price),
    fee: Number(c.fee ?? 0),
    tax: c.tax != null && Number(c.tax) > 0 ? Number(c.tax) : undefined,
    fxRate: c.fxRate != null ? Number(c.fxRate) : undefined,
    account: c.account || undefined,
    tradedAt: c.tradedAt,
    note: c.note || undefined,
    createdAt: c.createdAt ?? undefined,
    realizedGainLoss: c.realizedGainLoss != null ? Number(c.realizedGainLoss) : undefined,
  };
}

export function toCloudTransaction(t: Transaction) {
  return {
    clientId: t.id,
    symbol: t.symbol,
    type: t.type,
    shares: t.shares,
    price: t.price,
    fee: t.fee,
    tax: t.tax ?? 0,
    fxRate: t.fxRate ?? null,
    account: t.account ?? null,
    tradedAt: t.tradedAt,
    note: t.note || null,
  };
}

export function fromCloudAsset(a: CloudAsset, localId?: string): AssetSnapshot {
  return {
    id: localId ?? a.id,
    serverId: a.id,
    date: a.date,
    currency: a.currency,
    cash: Number(a.cash),
    securities: Number(a.securities),
    other: Number(a.other),
    note: a.note || undefined,
    auto: a.note === AUTO_SNAPSHOT_NOTE || undefined,
  };
}

/** 使用者填的內容是否相同；用來判斷上傳途中有沒有又被改過 */
export function sameContent(a: Transaction, b: Transaction): boolean {
  return JSON.stringify(toCloudTransaction(a)) === JSON.stringify(toCloudTransaction(b));
}

/** 尚未安全存到雲端：沒有 serverId，或有本機修改待送 */
export function needsUpload(item: {
  id: string;
  serverId?: string;
  syncState?: string;
}): boolean {
  return !isDemoId(item.id) && (!item.serverId || item.syncState != null);
}

/**
 * 以雲端為準，但保留所有還沒上傳的本機內容：
 *  - 本機有未送出的修改 → 保留本機版本
 *  - 本機沒有 serverId → 保留（離線新增）
 *  - 本機有 serverId 但雲端已不存在 → 在別台裝置刪掉了，移除
 */
export function mergeTransactions(
  local: Transaction[],
  cloud: CloudTransaction[],
  pendingDeletes: string[] = [],
): Transaction[] {
  const deleted = new Set(pendingDeletes);
  const byServerId = new Map(local.filter((t) => t.serverId).map((t) => [t.serverId!, t]));
  const byId = new Map(local.map((t) => [t.id, t]));
  const used = new Set<string>();
  const merged: Transaction[] = [];

  for (const c of cloud) {
    const match =
      byServerId.get(c.id) ?? (c.clientId ? byId.get(c.clientId) : undefined) ?? byId.get(c.id);
    if (match) used.add(match.id);
    if (deleted.has(c.id)) continue;
    merged.push(
      match?.serverId && match.syncState ? match : fromCloudTransaction(c, match?.id),
    );
  }
  for (const t of local) {
    if (used.has(t.id) || t.serverId || isDemoId(t.id)) continue;
    merged.push(t);
  }
  return merged;
}

export function mergeAssets(
  local: AssetSnapshot[],
  cloud: CloudAsset[],
  pendingDeletes: string[] = [],
): AssetSnapshot[] {
  const deleted = new Set(pendingDeletes);
  const key = (a: { date: string; currency: string }) => `${a.date}|${a.currency}`;
  const merged = new Map<string, AssetSnapshot>();
  const localByServerId = new Map(local.filter((a) => a.serverId).map((a) => [a.serverId!, a]));
  for (const c of cloud) {
    if (deleted.has(c.id)) continue;
    const match = localByServerId.get(c.id);
    merged.set(key(c), match?.syncState ? match : fromCloudAsset(c, match?.id));
  }
  for (const a of local) {
    if (isDemoId(a.id)) continue;
    // 同日同幣別以尚未上傳的本機版本為準，它比雲端新
    if (!a.serverId) merged.set(key(a), a);
  }
  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** 後端以「日期＋幣別」為唯一鍵；舊版允許同日多筆，上傳前先加總 */
export function combineSnapshots(assets: AssetSnapshot[]): AssetSnapshot[] {
  const map = new Map<string, AssetSnapshot>();
  for (const a of assets) {
    const key = `${a.date}|${a.currency}`;
    const prev = map.get(key);
    map.set(
      key,
      prev
        ? {
            ...prev,
            cash: prev.cash + a.cash,
            securities: prev.securities + a.securities,
            other: prev.other + a.other,
            note: [prev.note, a.note].filter(Boolean).join('、') || undefined,
          }
        : a,
    );
  }
  return [...map.values()];
}

function fingerprint(t: {
  symbol: string;
  type: string;
  shares: number | string;
  price: number | string;
  tradedAt: string;
}): string {
  return [t.symbol, t.type, Number(t.shares), Number(t.price), t.tradedAt].join('|');
}

/** 登入前記在本機、雲端帳本裡沒有相同內容的交易（同內容多筆時逐筆抵銷） */
export function findMissingInCloud(
  local: Transaction[],
  cloud: CloudTransaction[],
): Transaction[] {
  const counts = new Map<string, number>();
  for (const c of cloud) counts.set(fingerprint(c), (counts.get(fingerprint(c)) ?? 0) + 1);
  return local.filter((t) => {
    if (isDemoId(t.id)) return false;
    const k = fingerprint(t);
    const n = counts.get(k) ?? 0;
    if (n === 0) return true;
    counts.set(k, n - 1);
    return false;
  });
}

const TYPES = new Set(['BUY', 'SELL', 'DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT']);

/** 備份檔可能來自舊版或被手動改過：只收得進帳本引擎的資料列，並回報略過幾筆 */
export function sanitizeTransactions(input: unknown): { valid: Transaction[]; skipped: number } {
  if (!Array.isArray(input)) return { valid: [], skipped: 0 };
  const valid: Transaction[] = [];
  const seen = new Set<string>();
  input.forEach((raw, index) => {
    const t = raw as Partial<Transaction>;
    const ok =
      t != null &&
      typeof t.symbol === 'string' &&
      t.symbol.trim() !== '' &&
      TYPES.has(t.type as string) &&
      Number.isFinite(Number(t.shares)) &&
      Number(t.shares) > 0 &&
      Number.isFinite(Number(t.price)) &&
      Number(t.price) >= 0 &&
      typeof t.tradedAt === 'string' &&
      isValidISODate(t.tradedAt);
    if (!ok) return;
    let id = typeof t.id === 'string' && t.id ? t.id : `import-${index}`;
    while (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    valid.push({
      id,
      symbol: t.symbol!.trim().toUpperCase(),
      type: t.type!,
      shares: Number(t.shares),
      price: Number(t.price),
      fee: Math.max(0, Number(t.fee) || 0),
      tax: Number(t.tax) > 0 ? Number(t.tax) : undefined,
      fxRate: Number(t.fxRate) > 0 ? Number(t.fxRate) : undefined,
      account: t.account || undefined,
      tradedAt: t.tradedAt!,
      note: t.note || undefined,
      createdAt: t.createdAt || undefined,
    });
  });
  return { valid, skipped: input.length - valid.length };
}

/**
 * 舊資料沒有 createdAt。store 內由新到舊排列，所以從尾端往前給遞增的時間，
 * 保住同一天的輸入順序。
 */
export function backfillCreatedAt(newestFirst: Transaction[]): Transaction[] {
  const base = Date.parse('2000-01-01T00:00:00.000Z');
  const n = newestFirst.length;
  return newestFirst.map((t, i) =>
    t.createdAt ? t : { ...t, createdAt: new Date(base + (n - i)).toISOString() },
  );
}
