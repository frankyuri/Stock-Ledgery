import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Transaction } from '@/types/stock';

/** 記憶體裡的假雲端：行為比照後端（clientId 去重、匯出整份） */
const cloud = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  online: true,
  rejectDelete: false,
  seq: 0,
  calls: [] as string[],
  /** 測試可在某個請求送達時插入動作，模擬使用者同時操作 */
  onCall: null as null | ((name: string) => void | Promise<void>),
}));

vi.mock('@/services/api', () => {
  const httpError = (status: number, message: string) =>
    Object.assign(new Error(message), { response: { status, data: { error: { message } } } });
  const enter = async (name: string) => {
    await new Promise((r) => setTimeout(r)); // 網路請求不會在同一個瞬間完成
    if (!cloud.online) throw new Error('Network Error');
    cloud.calls.push(name);
    await cloud.onCall?.(name);
  };
  const upsert = (item: Record<string, unknown>) => {
    let row = cloud.rows.find((r) => r.clientId === item.clientId);
    if (!row) {
      cloud.seq += 1;
      row = { ...item, id: `00000000-0000-4000-8000-${String(cloud.seq).padStart(12, '0')}` };
      cloud.rows.push(row);
    }
    return row;
  };
  const ok = (data: unknown) => ({ data: { success: true, data } });
  return {
    apiClient: {
      get: async (url: string) => {
        await enter(`GET ${url}`);
        return ok({ transactions: cloud.rows.map((r) => ({ ...r })), assets: [], watchlist: [] });
      },
      post: async (url: string, body: any) => {
        const snapshot = JSON.parse(JSON.stringify(body ?? {}));
        await enter(`POST ${url}`);
        if (url === '/transactions') return ok({ transaction: upsert(snapshot) });
        if (url === '/transactions/batch') {
          return ok({ transactions: snapshot.items.map(upsert), rejected: [] });
        }
        if (url === '/backup/import') {
          cloud.rows = [];
          snapshot.transactions.forEach(upsert);
        }
        return ok({});
      },
      put: async (url: string, body: any) => {
        await enter('PUT');
        const row = cloud.rows.find((r) => url.endsWith(String(r.id)));
        if (!row) throw httpError(404, '找不到');
        Object.assign(row, body);
        return ok({ transaction: row });
      },
      delete: async (url: string) => {
        await enter('DELETE');
        if (cloud.rejectDelete) throw httpError(422, '刪除後會賣超');
        const i = cloud.rows.findIndex((r) => url.endsWith(String(r.id)));
        if (i === -1) throw httpError(404, '找不到');
        cloud.rows.splice(i, 1);
        return ok({});
      },
    },
  };
});

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
});

const { useStockStore, countUnsynced } = await import('./useStockStore');
const { useAuthStore } = await import('./useAuthStore');

const buy = (patch: Partial<Transaction> = {}) => ({
  symbol: 'AAPL',
  type: 'BUY' as const,
  shares: 10,
  price: 100,
  fee: 0,
  tradedAt: '2025-01-02',
  ...patch,
});
const store = () => useStockStore.getState();
const signIn = (id = 'user-a') =>
  useAuthStore.setState({ token: 'real-token', user: { id, email: 'a@example.test', name: 'A' } });
const signOut = () => useAuthStore.setState({ token: null, user: null });

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  storage.clear();
  Object.assign(cloud, { rows: [], online: true, rejectDelete: false, calls: [], onCall: null });
  store().clearAllData();
  useStockStore.setState({ ledgerOwner: null });
  signOut();
});

describe('離線與雲端同步', () => {
  it('離線新增的交易，恢復連線同步後還在，而且只上傳一次', async () => {
    signIn();
    await store().syncFromCloud();
    cloud.online = false;
    const res = await store().addTransaction(buy());
    expect(res).toMatchObject({ ok: true, synced: false });
    expect(await store().syncFromCloud()).toBe(false);
    expect(store().transactions).toHaveLength(1);
    expect(store().lastSyncError).toBeTruthy();

    cloud.online = true;
    await store().syncFromCloud();
    await store().syncFromCloud();
    expect(store().transactions).toHaveLength(1);
    expect(cloud.rows).toHaveLength(1);
    expect(countUnsynced(store())).toBe(0);
    expect(store().lastSyncError).toBeNull();
  });

  it('離線時的修改與刪除，連線後會送到雲端', async () => {
    signIn();
    await store().syncFromCloud();
    await store().addTransaction(buy());
    await store().addTransaction(buy({ symbol: 'MSFT' }));
    cloud.online = false;
    const [msft, aapl] = ['MSFT', 'AAPL'].map(
      (s) => store().transactions.find((t) => t.symbol === s)!,
    );
    await store().updateTransaction(aapl.id, { shares: 7 });
    await store().removeTransaction(msft.id);
    cloud.online = true;
    await store().syncFromCloud();
    expect(cloud.rows.map((r) => [r.symbol, r.shares])).toEqual([['AAPL', 7]]);
    expect(store().holdings).toMatchObject([{ symbol: 'AAPL', shares: 7 }]);
  });

  it('上傳途中又改了同一筆，最後雲端是新的內容', async () => {
    signIn();
    await store().syncFromCloud();
    cloud.online = false;
    await store().addTransaction(buy());
    cloud.online = true;
    const id = store().transactions[0].id;
    let edit: Promise<unknown> | undefined;
    cloud.onCall = (name) => {
      if (name === 'POST /transactions/batch' && !edit) {
        edit = store().updateTransaction(id, { shares: 3 });
      }
    };
    await store().syncFromCloud();
    await edit;
    expect(cloud.rows).toHaveLength(1);
    expect(cloud.rows[0].shares).toBe(3);
    expect(store().transactions[0].shares).toBe(3);
    expect(countUnsynced(store())).toBe(0);
  });

  it('上傳途中刪掉同一筆，不會從雲端跑回來', async () => {
    signIn();
    await store().syncFromCloud();
    cloud.online = false;
    await store().addTransaction(buy());
    cloud.online = true;
    const id = store().transactions[0].id;
    let removal: Promise<unknown> | undefined;
    cloud.onCall = (name) => {
      if (name === 'POST /transactions/batch' && !removal) {
        removal = store().removeTransaction(id);
      }
    };
    await store().syncFromCloud();
    await removal;
    expect(store().transactions).toHaveLength(0);
    expect(cloud.rows).toHaveLength(0);
  });

  it('雲端不接受刪除時，紀錄會回來並說明原因', async () => {
    signIn();
    await store().syncFromCloud();
    await store().addTransaction(buy());
    cloud.online = false;
    await store().removeTransaction(store().transactions[0].id);
    cloud.online = true;
    cloud.rejectDelete = true;
    await store().syncFromCloud();
    expect(store().transactions).toHaveLength(1);
    expect(store().lastSyncError).toContain('已還原');
  });
});

describe('登入前後的帳本', () => {
  it('雲端是空的：登入前的紀錄直接上傳', async () => {
    await store().addTransaction(buy());
    signIn();
    await store().syncFromCloud();
    expect(cloud.rows).toHaveLength(1);
    expect(store().unmergedLocal).toHaveLength(0);
  });

  it('示範資料不會上傳到雲端', async () => {
    store().loadDemoData();
    signIn();
    await store().syncFromCloud();
    expect(cloud.rows).toHaveLength(0);
    expect(store().isDemo).toBe(true);
  });

  it('已有自己的紀錄時，不會被示範資料蓋掉', async () => {
    await store().addTransaction(buy());
    expect(store().loadDemoData()).toBe(false);
    expect(store().transactions).toHaveLength(1);
  });

  it('雲端有資料：不同的本機紀錄先放一旁，選併入後才上傳', async () => {
    signIn();
    await store().syncFromCloud();
    await store().addTransaction(buy());
    signOut();
    store().clearAllData();
    useStockStore.setState({ ledgerOwner: null });
    await store().addTransaction(buy());
    await store().addTransaction(buy({ symbol: 'TSLA' }));
    signIn();
    await store().syncFromCloud();
    expect(store().transactions.map((t) => t.symbol)).toEqual(['AAPL']);
    expect(store().unmergedLocal.map((t) => t.symbol)).toEqual(['TSLA']);
    await store().resolveUnmerged('merge');
    expect(cloud.rows.map((r) => r.symbol).sort()).toEqual(['AAPL', 'TSLA']);
  });

  it('登出後本機清空；未上傳的異動在同一帳號下次登入時回來', async () => {
    signIn();
    await store().syncFromCloud();
    cloud.online = false;
    await store().addTransaction(buy());
    await useAuthStore.getState().logout();
    expect(store().transactions).toHaveLength(0);
    cloud.online = true;
    signIn('user-b');
    await store().syncFromCloud();
    expect(store().transactions).toHaveLength(0);
    await useAuthStore.getState().logout();
    signIn('user-a');
    await store().syncFromCloud();
    expect(store().transactions).toHaveLength(1);
    expect(cloud.rows).toHaveLength(1);
  });
});

describe('整份取代', () => {
  const backup = (transactions: Transaction[]) => ({
    version: 6,
    exportedAt: '2026-01-01T00:00:00.000Z',
    watchlist: ['AAPL'],
    transactions,
    assets: [],
  });

  it('登入後還沒同步成功就匯入備份，不會把雲端清空', async () => {
    cloud.rows = [{ id: '00000000-0000-4000-8000-00000000aaaa', clientId: 'old', ...buy({ symbol: 'OLD' }) }];
    signIn();
    cloud.online = false;
    expect(store().importBackup(backup([{ id: 'n1', ...buy({ symbol: 'NEW' }) }]))).toEqual({
      imported: 1,
      skipped: 0,
    });
    await store().syncFromCloud();
    cloud.online = true;
    await store().syncFromCloud();
    expect(cloud.rows.map((r) => r.symbol)).toEqual(['NEW']);
    expect(store().transactions.map((t) => t.symbol)).toEqual(['NEW']);
  });

  it('從雲端重新下載失敗時，本機內容不變', async () => {
    signIn();
    await store().syncFromCloud();
    cloud.online = false;
    await store().addTransaction(buy());
    expect(await store().reloadFromCloud()).toBe(false);
    expect(store().transactions).toHaveLength(1);
    cloud.online = true;
    expect(await store().reloadFromCloud()).toBe(true);
    expect(store().transactions).toHaveLength(0);
  });
});
