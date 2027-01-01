import { useState, useMemo } from 'react';
import { Trash2 } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useStockStore } from '@/store/useStockStore';
import { usePortfolioBundles } from '@/lib/hooks/usePortfolioBundles';
import {
  calculatePortfolioDrift,
  calculateCashInRebalance,
  calculateFullRebalance,
  estimateTradeCost,
  validateAndNormalizeAllocations,
  REBALANCE_PRESETS,
  DEFAULT_REBALANCE_SETTINGS,
  type HoldingPosition,
  type RebalanceSettings,
} from '@/lib/rebalanceAnalytics';
import { AllocationComparisonChart } from '@/components/charts/AllocationComparisonChart';
import { QuickTradeModal } from '@/components/modals/QuickTradeModal';
import { formatNumber } from '@/lib/format';
import { convert, guessCurrency } from '@/lib/fx';
import { useCurrency } from '@/lib/hooks/useCurrency';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';
import { MetricStrip } from '@/components/ui/MetricStrip';
import { PageHeader } from '@/components/ui/PageHeader';
import { cn } from '@/lib/cn';
import { useToast } from '@/lib/toast';
import type { TransactionType } from '@/types/stock';

export function Rebalance() {
  const toast = useToast();
  const { formatMoney, fxRates } = useCurrency();
  const feeDiscount = useAuthStore((s) => s.user?.feeDiscount) ?? 0.6;
  const holdings = useStockStore((s) => s.holdings);
  const rebalanceSettings = useStockStore((s) => s.rebalanceSettings);
  const setRebalanceSettings = useStockStore((s) => s.setRebalanceSettings);

  // 本地調整暫存狀態 (即時連動)
  const [settings, setSettings] = useState<RebalanceSettings>(rebalanceSettings);
  const [newSymbolInput, setNewSymbolInput] = useState('');

  // 快速記帳下單視窗狀態
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [tradeSymbol, setTradeSymbol] = useState('');
  const [tradeType, setTradeType] = useState<TransactionType>('BUY');

  // 抓取持股與目標標的的即時報價
  const targetSymbols = useMemo(
    () => settings.allocations.map((a) => a.symbol),
    [settings.allocations],
  );

  const allSymbolsToFetch = useMemo(() => {
    const set = new Set([...holdings.map((h) => h.symbol), ...targetSymbols]);
    return Array.from(set).filter((s) => s !== 'CASH');
  }, [holdings, targetSymbols]);

  const { bundles: chartBundles, isLoading } = usePortfolioBundles(allSymbolsToFetch);

  // 現有持股，單價與市值一律換算成台幣
  const holdingPositions: HoldingPosition[] = useMemo(() => {
    return holdings.map((h) => {
      const q = chartBundles[h.symbol]?.quote;
      const currency = q?.currency ?? guessCurrency(h.symbol);
      const price = convert(q?.price ?? h.avgCost, currency, 'TWD', fxRates) ?? 0;
      return {
        symbol: h.symbol,
        name: q?.name ?? h.symbol,
        shares: h.shares,
        currentPrice: price,
        marketValue: Math.round(h.shares * price),
        currency,
      };
    });
  }, [holdings, chartBundles, fxRates]);

  // 目標中但尚未持有的標的；抓不到報價時單價為 0，演算法會略過不給建議
  const fullHoldingPositions: HoldingPosition[] = useMemo(() => {
    const list = [...holdingPositions];
    const existingSet = new Set(list.map((p) => p.symbol));
    for (const alloc of settings.allocations) {
      if (existingSet.has(alloc.symbol)) continue;
      const q = chartBundles[alloc.symbol]?.quote;
      const currency = q?.currency ?? guessCurrency(alloc.symbol);
      const isCash = alloc.symbol === 'CASH';
      list.push({
        symbol: alloc.symbol,
        name: alloc.name ?? q?.name ?? alloc.symbol,
        shares: 0,
        currentPrice: isCash ? 1 : q ? (convert(q.price, currency, 'TWD', fxRates) ?? 0) : 0,
        marketValue: 0,
        currency: isCash ? 'TWD' : currency,
      });
    }
    return list;
  }, [holdingPositions, settings.allocations, chartBundles, fxRates]);

  const unpriced = useMemo(
    () => fullHoldingPositions.filter((p) => p.currentPrice <= 0).map((p) => p.symbol),
    [fullHoldingPositions],
  );

  // 檢查配置權重加總是否為 100%
  const allocationValidation = useMemo(() => {
    return validateAndNormalizeAllocations(settings.allocations);
  }, [settings.allocations]);

  // 計算偏離度
  const driftResult = useMemo(() => {
    return calculatePortfolioDrift(
      fullHoldingPositions,
      settings.allocations,
      settings.driftThreshold,
    );
  }, [fullHoldingPositions, settings.allocations, settings.driftThreshold]);

  // 計算新資金加碼最優化 (Cash-in Only)
  const cashInResult = useMemo(() => {
    return calculateCashInRebalance(
      fullHoldingPositions,
      settings.allocations,
      settings.newCashAmount,
      settings.shareLotSize,
    );
  }, [fullHoldingPositions, settings.allocations, settings.newCashAmount, settings.shareLotSize]);

  // 計算全盤直接再平衡 (Full Rebalance)
  const fullRebalanceResult = useMemo(() => {
    return calculateFullRebalance(
      fullHoldingPositions,
      settings.allocations,
      feeDiscount,
      settings.shareLotSize,
    );
  }, [fullHoldingPositions, settings.allocations, settings.shareLotSize, feeDiscount]);

  const tradingCost =
    settings.mode === 'FULL_REBALANCE'
      ? fullRebalanceResult.totalFeesAndTaxes
      : cashInResult.recommendations.reduce(
          (sum, r) => sum + estimateTradeCost(r.symbol, 'BUY', r.cost, feeDiscount).fee,
          0,
        );

  // 兩種模式整理成同一種清單
  const trades =
    settings.mode === 'CASH_IN_ONLY'
      ? cashInResult.recommendations
          .filter((r) => r.recommendedShares > 0)
          .map((r) => ({
            symbol: r.symbol,
            name: r.name,
            action: 'BUY' as const,
            shares: r.recommendedShares,
            amount: r.cost,
            note: `比重 ${r.actualWeight}% → ${r.postWeight}%`,
          }))
      : fullRebalanceResult.actions
          .filter((a) => a.action !== 'HOLD' && a.deltaShares !== 0)
          .map((a) => ({
            symbol: a.symbol,
            name: a.name,
            action: a.action as 'BUY' | 'SELL',
            shares: Math.abs(a.deltaShares),
            amount: a.estimatedAmount,
            note: `持股 ${formatNumber(a.currentShares)} → ${formatNumber(a.targetShares)} 股`,
          }));

  // 更新參數並持久化
  const updateSettings = <K extends keyof RebalanceSettings>(
    key: K,
    val: RebalanceSettings[K],
  ) => {
    const updated = { ...settings, [key]: val };
    setSettings(updated);
    setRebalanceSettings(updated);
  };

  // 更改特定標的目標權重
  const handleWeightChange = (symbol: string, newWeight: number) => {
    const updated = settings.allocations.map((a) =>
      a.symbol === symbol ? { ...a, targetWeight: newWeight } : a,
    );
    updateSettings('allocations', updated);
  };

  // 移除配置標的
  const handleRemoveAllocation = (symbol: string) => {
    if (settings.allocations.length <= 1) {
      toast.warning('至少需保留一檔配置標的');
      return;
    }
    const updated = settings.allocations.filter((a) => a.symbol !== symbol);
    updateSettings('allocations', updated);
  };

  // 新增配置標的
  const handleAddSymbol = () => {
    const norm = newSymbolInput.trim().toUpperCase();
    if (!norm) return;
    if (settings.allocations.some((a) => a.symbol === norm)) {
      toast.warning(`${norm} 已在配置清單中`);
      return;
    }
    const updated = [...settings.allocations, { symbol: norm, targetWeight: 0 }];
    updateSettings('allocations', updated);
    setNewSymbolInput('');
    toast.success(`已將 ${norm} 加入目標配置清單，請設定其目標權重`);
  };

  // 套用經典範本
  const handleApplyPreset = (presetId: string) => {
    const p = REBALANCE_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    updateSettings('allocations', p.allocations);
    toast.success(`已套用「${p.name}」目標配置`);
  };

  // 重設回預設設定
  const handleReset = () => {
    setSettings(DEFAULT_REBALANCE_SETTINGS);
    setRebalanceSettings(DEFAULT_REBALANCE_SETTINGS);
    toast.success('已恢復預設再平衡參數');
  };

  // 開啟快速記帳彈窗
  const openTradeModal = (symbol: string, type: TransactionType) => {
    setTradeSymbol(symbol);
    setTradeType(type);
    setTradeModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="再平衡" hint="比較目前配置與目標的差距，算出該買賣多少股。">
        <CurrencyToggle className="md:hidden" />
        <div className="segment" role="group" aria-label="再平衡方式">
          {(
            [
              ['CASH_IN_ONLY', '只加碼'],
              ['FULL_REBALANCE', '買賣都做'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => updateSettings('mode', mode)}
              aria-pressed={settings.mode === mode}
              className={cn('segment-item', settings.mode === mode && 'segment-item-on')}
            >
              {label}
            </button>
          ))}
        </div>
      </PageHeader>

      {unpriced.length > 0 && !isLoading && (
        <p className="rounded-xl bg-amber-100/70 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
          抓不到 {unpriced.join('、')} 的報價，這些標的不會出現在建議中。請確認代號是否正確。
        </p>
      )}

      <MetricStrip
        items={[
          {
            label: '投組總市值',
            value: formatMoney(driftResult.totalMarketValue, 'TWD'),
            hint: `持有 ${holdings.length} 檔，目標 ${settings.allocations.length} 檔`,
          },
          {
            label: '最大偏離',
            value: `±${driftResult.maxAbsDrift}%`,
            tone: driftResult.isPortfolioBalanced ? 'text-up' : 'text-down',
            hint: driftResult.isPortfolioBalanced
              ? `在容忍範圍 ±${settings.driftThreshold}% 內`
              : `超過容忍範圍 ±${settings.driftThreshold}%`,
          },
          settings.mode === 'CASH_IN_ONLY'
            ? {
                label: '要投入的資金',
                value: formatMoney(settings.newCashAmount, 'TWD'),
                hint: `分配後剩 ${formatMoney(cashInResult.cashRemaining, 'TWD')}`,
              }
            : {
                label: '需要買進',
                value: formatMoney(fullRebalanceResult.totalBuyAmount, 'TWD'),
                hint: `賣出 ${formatMoney(fullRebalanceResult.totalSellAmount, 'TWD')}，另需補 ${formatMoney(fullRebalanceResult.netRequiredCash, 'TWD')}`,
              },
          {
            label: '手續費與稅',
            value: formatMoney(tradingCost, 'TWD'),
            hint:
              settings.mode === 'CASH_IN_ONLY'
                ? '只買不賣，沒有證交稅'
                : '台股含手續費與證交稅，海外以零費用估算',
          },
        ]}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-title">目前比重與目標</h2>
                <p className="section-hint">差距超過 ±{settings.driftThreshold}% 才算偏離</p>
              </div>
            </div>
            <div className="card-body">
              <AllocationComparisonChart drifts={driftResult.drifts} />
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-title">建議的交易</h2>
                <p className="section-hint">
                  {settings.mode === 'CASH_IN_ONLY'
                    ? '不賣出任何持股，把新資金優先分給離目標最遠的標的'
                    : '賣出超過目標的部分，買進不足的部分'}
                </p>
              </div>
            </div>
            {!allocationValidation.isValid ? (
              <p className="card-body text-sm text-slate-500 dark:text-zinc-400">
                目標比重加總是 {allocationValidation.totalWeight}%，調整到 100% 後才會計算。
              </p>
            ) : trades.length === 0 ? (
              <p className="card-body text-sm text-slate-500 dark:text-zinc-400">
                {settings.mode === 'CASH_IN_ONLY'
                  ? '這筆資金買不到任何一個交易單位，請提高金額或改用零股。'
                  : '目前不需要調整。'}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                {trades.map((t) => (
                  <li
                    key={t.symbol}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-4 sm:px-6 sm:max-lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(8.5rem,auto)_auto] xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(8.5rem,auto)_auto]"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-zinc-100">{t.symbol}</p>
                      <p className="truncate text-xs text-slate-500 dark:text-zinc-400">{t.name}</p>
                    </div>
                    <div className="text-right">
                      <p className="num font-num font-semibold text-slate-900 dark:text-zinc-100">
                        {t.action === 'BUY' ? '買' : '賣'} {formatNumber(t.shares)} 股
                      </p>
                      <p className="num font-num text-xs text-slate-500 dark:text-zinc-400">
                        約 {formatMoney(t.amount, 'TWD')}
                      </p>
                    </div>
                    <p className="num whitespace-nowrap text-xs text-slate-500 dark:text-zinc-400 sm:max-lg:text-right xl:text-right">
                      {t.note}
                    </p>
                    <button
                      type="button"
                      onClick={() => openTradeModal(t.symbol, t.action)}
                      className="btn justify-self-end"
                    >
                      記帳
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="min-w-0 space-y-6">
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-title">目標比重</h2>
                <p className="section-hint">加總需要是 100%</p>
              </div>
              <span
                className={cn(
                  'num font-num text-lg font-semibold',
                  allocationValidation.isValid ? 'text-slate-900 dark:text-zinc-100' : 'text-down',
                )}
              >
                {allocationValidation.totalWeight}%
              </span>
            </div>
            <div className="card-body space-y-4">
              <label className="block">
                <span className="label-caps">套用範本</span>
                <select
                  className="input mt-1.5"
                  value=""
                  onChange={(e) => handleApplyPreset(e.target.value)}
                >
                  <option value="" disabled>
                    選擇一個配置
                  </option>
                  {REBALANCE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                {settings.allocations.map((item) => (
                  <li key={item.symbol} className="flex items-center gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                        {item.symbol === 'CASH' ? '現金' : item.symbol}
                      </p>
                      {item.name && item.symbol !== 'CASH' && (
                        <p className="truncate text-xs text-slate-500 dark:text-zinc-400">
                          {item.name}
                        </p>
                      )}
                    </div>
                    <input
                      type="number"
                      inputMode="decimal"
                      step={1}
                      min={0}
                      max={100}
                      aria-label={`${item.symbol} 目標比重`}
                      value={item.targetWeight}
                      onChange={(e) =>
                        handleWeightChange(item.symbol, Math.max(0, Number(e.target.value) || 0))
                      }
                      className="input num w-20 text-right font-num"
                    />
                    <span className="text-sm text-slate-500 dark:text-zinc-400">%</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveAllocation(item.symbol)}
                      className="btn-icon"
                      aria-label={`移除 ${item.symbol}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>

              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAddSymbol();
                }}
              >
                <input
                  type="text"
                  aria-label="新增標的代號"
                  placeholder="代號，例如 0050.TW"
                  value={newSymbolInput}
                  onChange={(e) => setNewSymbolInput(e.target.value)}
                  className="input flex-1"
                />
                <button type="submit" className="btn shrink-0">
                  加入
                </button>
              </form>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="section-title">計算條件</h2>
              <button type="button" onClick={handleReset} className="btn">
                恢復預設
              </button>
            </div>
            <div className="card-body space-y-5">
              {settings.mode === 'CASH_IN_ONLY' && (
                <label className="block">
                  <span className="label-caps">這次要投入的資金（台幣）</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    step={5000}
                    min={0}
                    value={settings.newCashAmount}
                    onChange={(e) =>
                      updateSettings('newCashAmount', Math.max(0, Number(e.target.value) || 0))
                    }
                    className="input num mt-1.5 font-num"
                  />
                </label>
              )}
              <div>
                <p className="label-caps">可以接受的偏離</p>
                <div className="segment mt-1.5" role="group" aria-label="可以接受的偏離">
                  {[1, 2, 3, 5].map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={settings.driftThreshold === t}
                      onClick={() => updateSettings('driftThreshold', t)}
                      className={cn(
                        'segment-item',
                        settings.driftThreshold === t && 'segment-item-on',
                      )}
                    >
                      ±{t}%
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="label-caps">台股最小交易單位</p>
                <div className="segment mt-1.5" role="group" aria-label="台股最小交易單位">
                  {(
                    [
                      ['FRACTIONAL_OR_ODD', '1 股（零股）'],
                      ['ROUND_LOT', '1,000 股（整張）'],
                    ] as const
                  ).map(([size, label]) => (
                    <button
                      key={size}
                      type="button"
                      aria-pressed={settings.shareLotSize === size}
                      onClick={() => updateSettings('shareLotSize', size)}
                      className={cn(
                        'segment-item',
                        settings.shareLotSize === size && 'segment-item-on',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* 快速記帳下單彈窗 */}
      {tradeModalOpen && (
        <QuickTradeModal
          isOpen={tradeModalOpen}
          onClose={() => setTradeModalOpen(false)}
          initialSymbol={tradeSymbol}
          initialType={tradeType}
        />
      )}
    </div>
  );
}
