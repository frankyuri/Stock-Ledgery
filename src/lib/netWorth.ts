import type { AssetSnapshot } from '@/types/stock';
import { convert, type FxRates } from './fx';

export interface NetWorthPoint {
  time: string;
  value: number;
  cash: number;
  securities: number;
  other: number;
}

export interface NetWorthSeries {
  points: NetWorthPoint[];
  /** 沒有匯率、未計入的幣別 */
  missingCurrencies: string[];
}

/** 每個幣別最新的一筆快照 */
export function latestByCurrency(assets: AssetSnapshot[]): Map<string, AssetSnapshot> {
  const latest = new Map<string, AssetSnapshot>();
  for (const a of assets) {
    const cur = latest.get(a.currency);
    if (!cur || a.date >= cur.date) latest.set(a.currency, a);
  }
  return latest;
}

/**
 * 把各幣別快照合併成一條淨值曲線。
 * 各幣別不一定同一天記錄，當天沒記的沿用上一筆，否則總額會忽高忽低。
 */
export function netWorthSeries(
  assets: AssetSnapshot[],
  base: string,
  rates: FxRates,
): NetWorthSeries {
  const missing = new Set<string>();
  const byDate = new Map<string, AssetSnapshot[]>();
  for (const a of assets) byDate.set(a.date, [...(byDate.get(a.date) ?? []), a]);

  const current = new Map<string, AssetSnapshot>();
  const points: NetWorthPoint[] = [];
  for (const time of [...byDate.keys()].sort()) {
    for (const a of byDate.get(time) ?? []) current.set(a.currency, a);
    const p = { time, value: 0, cash: 0, securities: 0, other: 0 };
    for (const a of current.values()) {
      const rate = convert(1, a.currency, base, rates);
      if (rate == null) {
        missing.add(a.currency);
        continue;
      }
      p.cash += a.cash * rate;
      p.securities += a.securities * rate;
      p.other += a.other * rate;
    }
    p.value = Math.round((p.cash + p.securities + p.other) * 100) / 100;
    points.push(p);
  }
  return { points, missingCurrencies: [...missing] };
}

/**
 * 今天該自動補上的快照：證券用目前市值，現金與其他資產沿用上一筆。
 * 使用者今天手動記過的幣別不動。
 */
export function buildAutoSnapshots(
  assets: AssetSnapshot[],
  securities: Map<string, number>,
  today: string,
  note: string,
): Omit<AssetSnapshot, 'id'>[] {
  const latest = latestByCurrency(assets.filter((a) => a.date <= today));
  const currencies = new Set([...securities.keys(), ...latest.keys()]);
  const result: Omit<AssetSnapshot, 'id'>[] = [];
  for (const currency of currencies) {
    const prev = latest.get(currency);
    if (prev?.date === today && !prev.auto) continue;
    const value = Math.round((securities.get(currency) ?? 0) * 100) / 100;
    const cash = prev?.cash ?? 0;
    const other = prev?.other ?? 0;
    if (value + cash + other === 0 && !prev) continue;
    // 同一天重複開啟時，變動很小就不重寫
    if (
      prev?.date === today &&
      Math.abs(prev.securities - value) <= Math.max(1, Math.abs(prev.securities)) * 0.001
    ) {
      continue;
    }
    result.push({ date: today, currency, cash, securities: value, other, note, auto: true });
  }
  return result;
}
