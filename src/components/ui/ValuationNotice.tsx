/** 合計不完整時說清楚缺了什麼 */
export function ValuationNotice({
  failedSymbols,
  missingCurrencies,
}: {
  failedSymbols: string[];
  missingCurrencies: string[];
}) {
  if (failedSymbols.length === 0 && missingCurrencies.length === 0) return null;
  return (
    <div
      role="status"
      className="rounded-xl bg-amber-100/70 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-400/10 dark:text-amber-200"
    >
      {failedSymbols.length > 0 && (
        <p>抓不到 {failedSymbols.join('、')} 的報價，暫時以持股成本計算，漲跌不計入今日變動。</p>
      )}
      {missingCurrencies.length > 0 && (
        <p>沒有 {missingCurrencies.join('、')} 的匯率，這些部位沒有計入合計。</p>
      )}
    </div>
  );
}
