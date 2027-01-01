/**
 * 帳本計算引擎（加權平均成本法）
 *
 * 全站唯一的重播邏輯：持股、已實現損益、超賣檢查都由 replayLedger 推導。
 * 本檔為純函式，不碰資料庫。
 */

export const TRANSACTION_TYPES = [
  'BUY',
  'SELL',
  'DIVIDEND',
  'STOCK_DIVIDEND',
  'SPLIT',
] as const;

export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export interface TransactionData {
  id: string;
  clientId?: string | null;
  symbol: string;
  type: TransactionType;
  /** BUY/SELL 為成交股數；DIVIDEND 為參與配息股數；STOCK_DIVIDEND 為配得新股數；SPLIT 為每 1 舊股換得的新股數 */
  shares: number;
  /** BUY/SELL 為每股成交價；DIVIDEND 為每股現金股利（稅前）；STOCK_DIVIDEND/SPLIT 為 0 */
  price: number;
  fee: number;
  tax?: number;
  /** 交易日當天 1 單位交易幣別可兌換的台幣 */
  fxRate?: number | null;
  /** 券商帳戶名稱 */
  account?: string | null;
  tradedAt: string;
  note?: string | null;
  realizedGainLoss?: number | null;
  /** 輸入時間；同一天的多筆交易以此還原輸入順序 */
  createdAt?: string | Date | null;
}

export interface Holding {
  symbol: string;
  shares: number;
  avgCost: number;
}

export interface OversoldSell {
  id: string;
  symbol: string;
  tradedAt: string;
  /** 欲賣出的股數 */
  requested: number;
  /** 輪到這筆賣出時實際可賣的股數 */
  available: number;
}

export interface LedgerReplay {
  holdings: Holding[];
  /** 依重播順序排列，realizedGainLoss 已重算（非 SELL 一律為 null） */
  transactions: TransactionData[];
  oversold: OversoldSell[];
}

/** 股數比較容差 */
export const SHARE_TOLERANCE = 1e-6;

export function round(n: number, decimals = 4): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

/** 未四捨五入的部位狀態；只有輸出時才取整，避免誤差逐筆累積 */
interface Position {
  shares: number;
  avgCost: number;
}

/** 沒有 createdAt 的資料視為「剛輸入」，排在同日最後並維持原陣列順序 */
function entryTime(t: TransactionData): number {
  if (t.createdAt == null) return Number.POSITIVE_INFINITY;
  const ms = t.createdAt instanceof Date ? t.createdAt.getTime() : Date.parse(t.createdAt);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
}

/** 依輸入順序（createdAt，其次原陣列順序）排序，不更動傳入的陣列 */
export function sortByEntryOrder<T extends TransactionData>(transactions: readonly T[]): T[] {
  return transactions
    .map((t, index) => ({ t, index, at: entryTime(t) }))
    .sort((a, b) => (a.at === b.at ? a.index - b.index : a.at < b.at ? -1 : 1))
    .map((x) => x.t);
}

/**
 * 重播整本帳。
 *
 * 依日期由舊到新；同一天、同一標的的順序為：
 * 分割 → 配股 → 買賣（依輸入順序）→ 現金股利（不影響股數與成本）。
 * 賣出超過當下可賣股數時，延後到當天該標的所有買進之後再試一次，
 * 仍不足才列為超賣（超賣的賣出照樣計算損益，並將持股歸零）。
 *
 * @param dropIfOversold 回傳 true 的超賣賣出會被略過：不影響部位，也不出現在 transactions 中，
 *                       但仍列在 oversold。供批次匯入逐筆拒絕使用。
 */
export function replayLedger(
  transactions: readonly TransactionData[],
  dropIfOversold?: (t: TransactionData) => boolean
): LedgerReplay {
  const positions = new Map<string, Position>();
  const output: TransactionData[] = [];
  const oversold: OversoldSell[] = [];

  // 依日期、標的分組；組內維持輸入順序
  const byDate = new Map<string, Map<string, TransactionData[]>>();
  for (const t of sortByEntryOrder(transactions)) {
    let bySymbol = byDate.get(t.tradedAt);
    if (!bySymbol) byDate.set(t.tradedAt, (bySymbol = new Map()));
    const group = bySymbol.get(t.symbol);
    if (group) group.push(t);
    else bySymbol.set(t.symbol, [t]);
  }

  const buy = (t: TransactionData) => {
    const shares = Number(t.shares);
    const cost = shares * Number(t.price) + Number(t.fee || 0) + Number(t.tax || 0);
    const prev = positions.get(t.symbol) ?? { shares: 0, avgCost: 0 };
    const nextShares = prev.shares + shares;
    positions.set(t.symbol, {
      shares: nextShares,
      avgCost: nextShares > 0 ? (prev.shares * prev.avgCost + cost) / nextShares : prev.avgCost,
    });
    output.push({ ...t, realizedGainLoss: null });
  };

  const exceedsHolding = (t: TransactionData) =>
    Number(t.shares) > (positions.get(t.symbol)?.shares ?? 0) + SHARE_TOLERANCE;

  const sell = (t: TransactionData) => {
    const shares = Number(t.shares);
    const prev = positions.get(t.symbol);

    if (exceedsHolding(t)) {
      oversold.push({
        id: t.id,
        symbol: t.symbol,
        tradedAt: t.tradedAt,
        requested: shares,
        available: round(prev?.shares ?? 0, 8),
      });
      if (dropIfOversold?.(t)) return;
    }

    // 賣超（只會出現在舊備份）時，沒有成本依據的股數不計損益，否則整筆賣出金額會被當成獲利。
    // 與前端 src/lib/ledger.ts 一致。
    const avgCostBeforeSell = prev?.avgCost ?? 0;
    const covered = Math.min(shares, prev?.shares ?? 0);
    const realized =
      covered > 0
        ? round(
            (Number(t.price) - avgCostBeforeSell) * covered -
              Number(t.fee || 0) -
              Number(t.tax || 0),
            4
          )
        : 0;

    const remaining = (prev?.shares ?? 0) - shares;
    if (remaining <= SHARE_TOLERANCE) positions.delete(t.symbol);
    else positions.set(t.symbol, { shares: remaining, avgCost: avgCostBeforeSell });

    output.push({ ...t, realizedGainLoss: realized });
  };

  for (const date of [...byDate.keys()].sort()) {
    for (const [symbol, group] of byDate.get(date)!) {
      for (const t of group) {
        if (t.type !== 'SPLIT') continue;
        const pos = positions.get(symbol);
        const ratio = Number(t.shares);
        if (pos && ratio > 0) {
          positions.set(symbol, { shares: pos.shares * ratio, avgCost: pos.avgCost / ratio });
        }
        output.push({ ...t, realizedGainLoss: null });
      }

      for (const t of group) {
        if (t.type !== 'STOCK_DIVIDEND') continue;
        // 總成本不變，新股攤低均價
        const pos = positions.get(symbol) ?? { shares: 0, avgCost: 0 };
        const nextShares = pos.shares + Number(t.shares);
        positions.set(symbol, {
          shares: nextShares,
          avgCost: nextShares > 0 ? (pos.shares * pos.avgCost) / nextShares : 0,
        });
        output.push({ ...t, realizedGainLoss: null });
      }

      const postponed: TransactionData[] = [];
      for (const t of group) {
        if (t.type === 'BUY') buy(t);
        else if (t.type === 'SELL') {
          if (exceedsHolding(t)) postponed.push(t);
          else sell(t);
        }
      }
      postponed.forEach(sell);

      for (const t of group) {
        if (t.type === 'DIVIDEND') output.push({ ...t, realizedGainLoss: null });
      }
    }
  }

  const holdings: Holding[] = [];
  for (const [symbol, pos] of positions) {
    if (pos.shares <= SHARE_TOLERANCE) continue;
    holdings.push({ symbol, shares: round(pos.shares, 8), avgCost: round(pos.avgCost, 6) });
  }

  return { holdings, transactions: output, oversold };
}

/**
 * 從歷史交易記錄重新計算持股（加權平均成本法）
 */
export function reconcileHoldings(transactions: readonly TransactionData[]): Holding[] {
  return replayLedger(transactions).holdings;
}

/**
 * 重新計算所有 SELL 交易的已實現損益（依重播順序回傳）
 */
export function recalculateAllRealizedGains(
  transactions: readonly TransactionData[]
): TransactionData[] {
  return replayLedger(transactions).transactions;
}

/**
 * 計算單筆 SELL 新單之預計已實現損益（在寫入資料庫前）。
 * 未提供 tradedAt 時，視為在所有歷史交易之後賣出。
 */
export function computeRealizedForSell(
  transactions: readonly TransactionData[],
  pending: {
    symbol: string;
    shares: number;
    price: number;
    fee: number;
    tax?: number;
    tradedAt?: string;
  }
): { realizedGainLoss: number; holdingBeforeSell: Holding | null } {
  const tradedAt = pending.tradedAt ?? '9999-12-31';
  const pendingTxn: TransactionData = { ...pending, id: '__pending__', type: 'SELL', tradedAt };

  const result = replayLedger([...transactions, pendingTxn]).transactions.find(
    (t) => t.id === pendingTxn.id
  );
  const holdingBeforeSell =
    reconcileHoldings(transactions.filter((t) => t.tradedAt <= tradedAt)).find(
      (h) => h.symbol === pending.symbol
    ) ?? null;

  return { realizedGainLoss: result?.realizedGainLoss ?? 0, holdingBeforeSell };
}

/** 比對重播前後的超賣清單，找出「因為這次變更才發生」的超賣 */
export function findNewlyOversold(
  before: readonly OversoldSell[],
  after: readonly OversoldSell[]
): OversoldSell[] {
  const known = new Set(before.map((o) => `${o.id}|${o.symbol}`));
  return after.filter((o) => !known.has(`${o.id}|${o.symbol}`));
}

export interface BatchPlan {
  /** 可寫入的新交易（維持傳入順序） */
  accepted: TransactionData[];
  /** 會造成超賣而被拒絕的新交易 */
  rejected: Array<{ transaction: TransactionData; cause: OversoldSell }>;
  /** 既有交易加上 accepted 後的重播結果 */
  replay: LedgerReplay;
}

/** planBatch 最多嘗試的輪數；正常資料一兩輪就會收斂，上限是為了避免刻意構造的資料拖垮伺服器 */
const MAX_PLAN_ROUNDS = 20;

const reducesShares = (t: TransactionData) =>
  t.type === 'SELL' || (t.type === 'SPLIT' && Number(t.shares) < 1);

/**
 * 找出哪些新的賣出／反向分割佔用了既有賣出的可賣股數（同標的由最近的開始往前取）。
 * 只依時間順序走訪一次；股數一律換算成第一次分割前的單位，才能跨分割比較。
 */
function findCulprits(
  replayed: readonly TransactionData[],
  broken: readonly OversoldSell[],
  incomingIds: ReadonlySet<string>
): Map<string, OversoldSell> {
  const brokenById = new Map(broken.map((o) => [o.id, o]));
  const culprits = new Map<string, OversoldSell>();
  const states = new Map<
    string,
    { ratio: number; credit: number; candidates: Array<{ id: string; freed: number }> }
  >();

  for (const t of replayed) {
    if (t.type !== 'SELL' && t.type !== 'SPLIT') continue;
    let state = states.get(t.symbol);
    if (!state) states.set(t.symbol, (state = { ratio: 1, credit: 0, candidates: [] }));

    if (t.type === 'SPLIT') {
      state.ratio *= Number(t.shares);
      // 拒絕分割能釋出多少股數要重播才知道，先視為足夠，下一輪再確認
      if (incomingIds.has(t.id) && reducesShares(t)) {
        state.candidates.push({ id: t.id, freed: Number.POSITIVE_INFINITY });
      }
      continue;
    }

    if (incomingIds.has(t.id)) {
      state.candidates.push({ id: t.id, freed: Number(t.shares) / state.ratio });
      continue;
    }
    const cause = brokenById.get(t.id);
    if (!cause) continue;
    const missing = (cause.requested - cause.available) / state.ratio;
    const tolerance = SHARE_TOLERANCE / state.ratio;
    while (state.credit + tolerance < missing && state.candidates.length > 0) {
      const candidate = state.candidates.pop()!;
      culprits.set(candidate.id, cause);
      state.credit += candidate.freed;
    }
    // 多釋出的股數可留給之後的賣出使用
    state.credit = Math.max(0, state.credit - missing);
  }
  return culprits;
}

/**
 * 決定一批新交易中哪些可以寫入。
 *
 * 以日期順序重播，因此檔案內「賣出列在買進之前」不會被誤判。
 * 新的賣出若超賣就單獨拒絕；若是讓「既有的」賣出變成超賣，
 * 則由最接近該筆的新賣出（或反向分割）往前拒絕，直到既有帳本恢復原狀。
 */
export function planBatch(
  existing: readonly TransactionData[],
  incoming: readonly TransactionData[]
): BatchPlan {
  const baseline = replayLedger(existing).oversold;
  const incomingIds = new Set(incoming.map((t) => t.id));
  const evicted = new Map<string, OversoldSell>();

  for (let round = 1; ; round += 1) {
    const candidates = incoming.filter((t) => !evicted.has(t.id));
    const replay = replayLedger([...existing, ...candidates], (t) => incomingIds.has(t.id));
    const fresh = findNewlyOversold(baseline, replay.oversold);
    const broken = fresh.filter((o) => !incomingIds.has(o.id));
    const culprits = findCulprits(replay.transactions, broken, incomingIds);

    if (culprits.size > 0) {
      if (round >= MAX_PLAN_ROUNDS) {
        // 仍未收斂：保守地拒絕受影響標的所有會減少股數的新交易
        const causes = new Map(broken.map((o) => [o.symbol, o]));
        for (const t of candidates) {
          const cause = causes.get(t.symbol);
          if (cause && reducesShares(t)) culprits.set(t.id, cause);
        }
      }
      culprits.forEach((cause, id) => evicted.set(id, cause));
      continue;
    }

    const dropped = new Map(
      fresh.filter((o) => incomingIds.has(o.id)).map((o) => [o.id, o] as const)
    );
    const causeOf = (t: TransactionData) => evicted.get(t.id) ?? dropped.get(t.id);
    return {
      accepted: incoming.filter((t) => !causeOf(t)),
      rejected: incoming
        .filter((t) => causeOf(t))
        .map((transaction) => ({ transaction, cause: causeOf(transaction)! })),
      replay,
    };
  }
}
