/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 後端網址，預設 /api/v1（同網域） */
  readonly VITE_API_BASE_URL?: string;
  /** 設為 'false' 時隱藏登入、雲端同步與推播 */
  readonly VITE_CLOUD_ENABLED?: string;
  readonly VITE_USE_MOCK?: string;
  readonly VITE_YAHOO_PROXY_URL?: string;
  readonly VITE_LINE_FRIEND_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
