# Stocktify

[![CI](https://github.com/frankyuri/Stock-Ledgery/actions/workflows/ci.yml/badge.svg)](https://github.com/frankyuri/Stock-Ledgery/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-slate)](LICENSE)

台股與美股的投資帳本。記下買賣與股利，持股、均價、損益、股利現金流和稅務試算都由這份紀錄算出來。

不需要帳號也能用：帳本存在瀏覽器裡，可以隨時下載備份檔。自己架後端之後，才有登入、多裝置同步、LINE 與 Discord 通知。

## 功能

| 頁面 | 內容 |
| --- | --- |
| 大盤、個股 | 主要指數、自選股、K 線（均線、布林、RSI）、自己的買賣點與配息 |
| 資產總覽、持股明細 | 換算成台幣或美元的市值、損益、匯差、月報 |
| 交易紀錄 | 買賣、現金股利、配股、分割；匯入與匯出 CSV |
| 股利 | 未來 12 個月預估入帳、殖利率、台股即將除權息 |
| 績效與風險 | 時間加權與資金加權報酬率、夏普值、最大回撤、相關係數、歷史情境試算 |
| 再平衡 | 目標配置的差距，以及該買賣多少股 |
| 稅務試算 | 二代健保補充保費、股利合併或分開計稅、海外所得 |
| 財務自由試算 | 預估達標時間與蒙地卡羅模擬 |
| 淨值 | 現金、證券與其他資產的每日快照 |

匯入支援永豐、富邦、國泰、元大、Interactive Brokers、Firstrade、Charles Schwab，以及自己匯出的 CSV。

### 計算規則

- 均價採加權平均，含手續費。同一天的順序是分割、配股、買賣；先輸入賣出、後輸入買進也不算賣超。
- 規則寫在前端 [`src/lib/ledger.ts`](src/lib/ledger.ts) 與後端 [`server/src/services/accounting.ts`](server/src/services/accounting.ts)。改其中一邊時另一邊也要改，`src/lib/ledger.test.ts` 會用隨機帳本比對兩邊結果。
- 稅務與退休試算是估計值，申報前請以主管機關公告為準。

## 只用前端

```bash
npm install
npm run dev
```

打開 http://localhost:5173 。行情經由 Vite 代理向 Yahoo Finance 取得，不需要金鑰。

| 環境變數 | 用途 |
| --- | --- |
| `VITE_CLOUD_ENABLED` | 設為 `false` 時隱藏登入、同步與通知 |
| `VITE_API_BASE_URL` | 後端網址，含 `/api/v1`；預設走同網域的 `/api/v1` |
| `VITE_YAHOO_PROXY_URL` | 正式環境的行情代理，見下方「部署」 |
| `VITE_LINE_FRIEND_URL` | LINE 官方帳號的加好友連結 |
| `VITE_USE_MOCK` | 設為 `true` 時改用假行情 |

## 加上後端

需要 Node.js 22 以上與 Docker。

```bash
cp server/.env.example server/.env   # 依檔案裡的說明填寫標示「必填」的欄位
docker compose --env-file server/.env up -d
```

這會啟動 PostgreSQL、Redis 與 API（http://localhost:8080 ）。要改後端程式時，只用 Docker 跑資料庫，API 在本機執行：

```bash
docker compose --env-file server/.env up -d postgres redis
npm --prefix server install
npm --prefix server run prisma:push
npm run server:dev
```

- `POSTGRES_PASSWORD` 只在第一次建立資料庫時生效。資料庫已經存在時，要進去用 `ALTER USER` 改密碼，改 `.env` 沒有用。
- 登入用的 cookie 是 `SameSite=Lax`，前端與 API 必須在同一個網站底下（例如 `app.example.com` 與 `api.example.com`）。前端放 `github.io`、API 放別的網域時，重新整理後會被登出，LINE 登入也無法完成。

## 測試

```bash
npm run lint
npm test              # 前端
npm run server:test   # 後端
npm run build         # 型別檢查與建置
```

Pull request 會自動執行以上檢查。`src/qa` 裡有 3 項需要真的後端，偵測不到時會略過。

## 部署

推送到 `main` 會由 GitHub Actions 部署前端到 GitHub Pages，平日 18:30 也會重新部署一次，更新台股清單、除權息與休市日（`npm run data:tw`）。

1. 行情代理：把 [`workers/yahoo-proxy.js`](workers/yahoo-proxy.js) 部署到 Cloudflare Workers，`ALLOWED_ORIGINS` 要包含你的網站網址，再把 Worker 網址設成 repository secret `YAHOO_PROXY_URL`。
2. 後端（選用）：在 repository variables 設定 `API_BASE_URL`。沒有設定時，網站不會顯示登入、同步與通知。

## 目錄

```
src/
  lib/          計算規則（純函式，測試放在旁邊）
  store/        帳本、登入狀態與雲端同步
  services/     行情與後端 API
  components/   畫面元件
  pages/        各頁面
server/         Fastify、Prisma、BullMQ
scripts/        產生台股清單、除權息與休市日
workers/        行情代理
docs/design/    設計原則
```

使用 React 18、TypeScript、Vite、Tailwind CSS、Zustand、TanStack Query、Lightweight Charts。

## 授權

[MIT](LICENSE)
