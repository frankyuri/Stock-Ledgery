export type Resolution = '1D' | '1W' | '1M';

export interface Candle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Quote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  previousClose: number;
  open?: number;
  dayHigh?: number;
  dayLow?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  volume?: number;
  avgVolume?: number;
  currency: string;
  exchangeName?: string;
  marketCap?: number;
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange: string;
}

export interface Holding {
  symbol: string;
  shares: number;
  avgCost: number;
  /** 買進時的加權平均匯率（1 單位原幣 = 多少 TWD）；任一批沒有記匯率就不提供 */
  avgFxRate?: number;
}

export interface PortfolioHolding {
  symbol: string;
  name: string;
  shares: number;
  avgCost: number;
  price: number;
  change: number;
  changePercent: number;
  marketValue: number;
  gainLoss: number;
  gainLossPercent: number;
  currency: string;
  avgFxRate?: number;
}

export type TransactionType = 'BUY' | 'SELL' | 'DIVIDEND' | 'STOCK_DIVIDEND' | 'SPLIT';

/**
 * 帳本的一筆紀錄。shares / price 依類型有不同意義：
 *  - BUY / SELL：成交股數、每股成交價
 *  - DIVIDEND：配息時的股數、每股現金股利（淨額 = shares × price − fee − tax）
 *  - STOCK_DIVIDEND：配發到的新股數、price = 0
 *  - SPLIT：1 股變成幾股（1 拆 4 填 4；10 併 1 填 0.1）、price = 0
 */
export interface Transaction {
  id: string;
  symbol: string;
  type: TransactionType;
  shares: number;
  price: number;
  fee: number;
  /** 證交稅、股利扣繳稅、補充保費 */
  tax?: number;
  /** 成交日匯率：1 單位原幣 = 多少 TWD。台幣交易不填 */
  fxRate?: number;
  /** 券商帳戶名稱 */
  account?: string;
  tradedAt: string;
  note?: string;
  /** 建立時間（ISO），同一天的買賣先後以此判斷 */
  createdAt?: string;
  /** 賣出時的已實現損益：(price − 賣出前均價) × shares − fee − tax */
  realizedGainLoss?: number;
  /** 雲端資料列的 id；沒有代表尚未上傳 */
  serverId?: string;
  /** pending：等待上傳；failed：雲端拒收，原因見 syncError */
  syncState?: 'pending' | 'failed';
  syncError?: string;
}

export interface DividendEvent {
  date: string;
  amount: number;
}

export interface SplitEvent {
  date: string;
  numerator: number;
  denominator: number;
  ratio: number;
}

export interface AssetSnapshot {
  id: string;
  date: string;
  cash: number;
  securities: number;
  other: number;
  currency: string;
  note?: string;
  /** 由系統每日自動記錄 */
  auto?: boolean;
  serverId?: string;
  syncState?: 'pending' | 'failed';
  syncError?: string;
}

export type { FireSettings, FireType } from '@/lib/fireAnalytics';
export type { RebalanceSettings, TargetAllocationItem } from '@/lib/rebalanceAnalytics';
