import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { apiClient, apiErrorMessage } from '@/services/api';
import { countUnsynced, useStockStore } from './useStockStore';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string;
  currency?: string;
  taxRate?: number;
  feeDiscount?: number;
  lineUserId?: string;
  lineDisplayName?: string;
  lineBoundAt?: string;
}

interface AuthOptions {
  /** 剛用 LINE 授權過，登入或註冊後一併綁定 */
  linkLine?: boolean;
}

interface AuthState {
  user: AuthUser | null;
  token: string | null;
  isLoading: boolean;
  setToken: (token: string | null) => void;
  setUser: (user: AuthUser | null) => void;
  /** 真實後端登入 */
  login: (email: string, password: string, options?: AuthOptions) => Promise<void>;
  /** 真實後端註冊 */
  register: (email: string, password: string, name: string, options?: AuthOptions) => Promise<void>;
  /** LINE 登入導回後，用瀏覽器裡的 refresh cookie 換取登入狀態 */
  completeLineLogin: () => Promise<void>;
  /** 啟動檢查並還原 Session (GET /auth/me) */
  bootstrap: () => Promise<void>;
  /** demo 用 mock 登入 */
  /** demo 用 mock 註冊 */
  /** 主動登出：帳本一併移出這台裝置 */
  logout: () => Promise<void>;
  /** 工作階段過期：只清掉登入狀態，帳本與未上傳的異動留著 */
  expireSession: () => void;
  /** 重新讀取帳號資料（例如剛綁定 LINE） */
  refreshProfile: () => Promise<void>;
  unbindLine: () => void;
  updateProfile: (patch: Partial<AuthUser>) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isLoading: false,

      setToken: (token) => set({ token }),
      setUser: (user) => set({ user }),

      login: async (email, password, options) => {
        try {
          const res = await apiClient.post('/auth/login', { email, password, ...options });
          const { user, accessToken } = res.data.data;
          set({ user, token: accessToken });
          // 登入後拉取雲端帳本，同步最新交易與庫存
          useStockStore.getState().syncFromCloud().catch(() => {});
        } catch (err) {
          throw new Error(apiErrorMessage(err) ?? '連不上伺服器，請稍後再試');
        }
      },

      register: async (email, password, name, options) => {
        try {
          const res = await apiClient.post('/auth/register', {
            email,
            password,
            name,
            ...options,
          });
          const { user, accessToken } = res.data.data;
          set({ user, token: accessToken });
          // 註冊後若本地已有記帳資料，自動為用戶備份上雲
          useStockStore.getState().syncFromCloud().catch(() => {});
        } catch (err) {
          throw new Error(apiErrorMessage(err) ?? '連不上伺服器，請稍後再試');
        }
      },

      completeLineLogin: async () => {
        const res = await apiClient.post('/auth/refresh', {});
        const token = res.data?.data?.accessToken;
        if (!token) throw new Error('沒有取得登入狀態');
        set({ token });
        try {
          await get().refreshProfile();
        } catch (err) {
          set({ token: null });
          throw err;
        }
        useStockStore.getState().syncFromCloud().catch(() => {});
      },

      refreshProfile: async () => {
        const res = await apiClient.get('/auth/me');
        const user = res.data?.data?.user;
        if (!user) throw new Error('讀不到帳號資料');
        set({ user });
      },

      bootstrap: async () => {
        const token = get().token;
        if (!token) return;
        set({ isLoading: true });
        try {
          const res = await apiClient.get('/auth/me');
          if (res.data?.success && res.data?.data?.user) {
            set({ user: res.data.data.user });
            // 還原 session 後在背景同步雲端資料
            useStockStore.getState().syncFromCloud().catch(() => {});
          }
        } catch {
          console.warn('[Auth bootstrap warn]: Session 可能已失效');
        } finally {
          set({ isLoading: false });
        }
      },

      logout: async () => {
        const stock = useStockStore.getState();
        if (countUnsynced(stock) > 0) await stock.syncFromCloud().catch(() => false);
        try {
          await apiClient.post('/auth/logout');
        } catch {
          /* 離線也要能登出 */
        }
        useStockStore.getState().detachAccount();
        set({ user: null, token: null });
      },

      expireSession: () => set({ user: null, token: null }),

      unbindLine: () =>
        set((s) =>
          s.user
            ? {
                user: {
                  ...s.user,
                  lineUserId: undefined,
                  lineDisplayName: undefined,
                  lineBoundAt: undefined,
                },
              }
            : s
        ),

      updateProfile: (patch) =>
        set((s) => (s.user ? { user: { ...s.user, ...patch } } : s)),
    }),
    { name: 'stock-ledgery-auth', version: 1 }
  )
);
