import { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { FireProjectionChart } from '@/components/charts/FireProjectionChart';
import { MonteCarloPanel } from '@/components/fire/MonteCarloPanel';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';
import { Meter } from '@/components/ui/Meter';
import { MetricStrip } from '@/components/ui/MetricStrip';
import { PageHeader } from '@/components/ui/PageHeader';
import { cn } from '@/lib/cn';
import {
  DEFAULT_FIRE_SETTINGS,
  simulateFire,
  type FireSettings,
  type FireType,
} from '@/lib/fireAnalytics';
import { convert } from '@/lib/fx';
import { useCurrency } from '@/lib/hooks/useCurrency';
import { useDividendOverview } from '@/lib/hooks/useDividendOverview';
import { useToast } from '@/lib/toast';
import { useStockStore } from '@/store/useStockStore';

const SWR_PRESETS = [3, 3.5, 4, 4.5, 5];

const FIRE_TYPES: { type: FireType; label: string; hint: string }[] = [
  { type: 'LEAN', label: '精簡', hint: '支應 75% 的開銷' },
  { type: 'STANDARD', label: '標準', hint: '支應全部開銷' },
  { type: 'FAT', label: '寬裕', hint: '支應 135% 的開銷' },
  { type: 'BARISTA', label: '半退休', hint: '投資付一半，兼職付一半' },
];

export function FireTracker() {
  const toast = useToast();
  const { formatMoney, fxRates } = useCurrency();
  const assets = useStockStore((s) => s.assets);
  const fireSettings = useStockStore((s) => s.fireSettings);
  const setFireSettings = useStockStore((s) => s.setFireSettings);

  // 本地調整暫存狀態 (即時連動)
  const [params, setParams] = useState<FireSettings>(fireSettings);
  const [chartMode, setChartMode] = useState<'PROJECTION' | 'MONTE_CARLO'>('PROJECTION');

  const { overview: dividendOverview } = useDividendOverview('TWD');
  const portfolioMarketValue = dividendOverview?.totalMarketValue ?? 0;

  // 各幣別最新一筆快照的現金與其他資產，換算成台幣
  const cashAndOtherAssets = useMemo(() => {
    const latest = new Map<string, (typeof assets)[number]>();
    for (const a of assets) {
      const cur = latest.get(a.currency);
      if (!cur || a.date > cur.date) latest.set(a.currency, a);
    }
    return [...latest.values()].reduce(
      (sum, a) => sum + (convert(a.cash + a.other, a.currency, 'TWD', fxRates) ?? 0),
      0,
    );
  }, [assets, fxRates]);

  const currentNetWorth = Math.round(portfolioMarketValue + cashAndOtherAssets);
  const currentAnnualDividends = Math.round(dividendOverview?.totalAnnualIncome ?? 0);

  // 執行 FIRE 模擬運算
  const sim = useMemo(() => {
    return simulateFire(params, currentNetWorth, currentAnnualDividends);
  }, [params, currentNetWorth, currentAnnualDividends]);

  // 更新參數並持久化
  const updateParam = <K extends keyof FireSettings>(
    key: K,
    val: FireSettings[K],
  ) => {
    const updated = { ...params, [key]: val };
    setParams(updated);
    setFireSettings(updated);
  };

  const handleReset = () => {
    setParams(DEFAULT_FIRE_SETTINGS);
    setFireSettings(DEFAULT_FIRE_SETTINGS);
    toast.success('已恢復預設 FIRE 參數設定');
  };

  const money = (v: number) => formatMoney(v, 'TWD');
  const targetOf: Record<FireType, number> = {
    LEAN: sim.targets.leanTarget,
    STANDARD: sim.targets.standardTarget,
    FAT: sim.targets.fatTarget,
    BARISTA: sim.targets.baristaTarget,
  };
  const withdrawalCoverage =
    params.monthlyExpense > 0
      ? (sim.currentMonthlySafeWithdrawal / params.monthlyExpense) * 100
      : 0;
  const unlocked = sim.milestones.filter((m) => m.isUnlocked).length;

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader title="財務自由試算" hint="用目前的資產、股利與每月投入，估算什麼時候能靠投資過生活。">
        <CurrencyToggle className="md:hidden" />
        <div className="segment" role="group" aria-label="目標類型">
          {FIRE_TYPES.map((t) => (
            <button
              key={t.type}
              type="button"
              onClick={() => updateParam('targetFireType', t.type)}
              aria-pressed={params.targetFireType === t.type}
              className={cn(
                'segment-item',
                params.targetFireType === t.type && 'segment-item-on',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </PageHeader>

      <section className="card card-body">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <div>
            <h2 className="text-sm text-slate-500 dark:text-zinc-400">離目標還有</h2>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-zinc-100 sm:text-3xl">
              {sim.formattedCountdown}
            </p>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-zinc-400">
              {sim.estimatedTargetDate
                ? `預計 ${sim.estimatedTargetDate.formatted}${
                    sim.estimatedAgeAtRetirement ? `，${sim.estimatedAgeAtRetirement} 歲` : ''
                  }`
                : '以目前的條件還算不出達成時間'}
            </p>
          </div>
          <p className="num text-right font-num text-3xl font-semibold text-slate-900 dark:text-zinc-100 sm:text-4xl">
            {sim.progressPercent}%
          </p>
        </div>
        <Meter percent={sim.progressPercent} label="目標達成率" className="mt-5 h-8" />
        <div className="num mt-2.5 flex flex-wrap justify-between gap-x-6 gap-y-1 font-num text-sm text-slate-600 dark:text-zinc-300">
          <span>目前 {money(sim.currentNetWorth)}</span>
          <span>還差 {money(sim.remainingGap)}</span>
          <span>目標 {money(sim.targets.activeTarget)}</span>
        </div>
      </section>

      <MetricStrip
        items={[
          {
            label: '股利支應開銷',
            value: `${sim.dividendCoveragePercent}%`,
            hint: `每月約 ${money(sim.currentMonthlyDividends)}`,
          },
          {
            label: '全年股利',
            value: money(sim.currentAnnualDividends),
            hint: '稅前預估',
          },
          {
            label: `現在每月可提領（${params.swr}%）`,
            value: money(sim.currentMonthlySafeWithdrawal),
            hint: `開銷的 ${withdrawalCoverage.toFixed(1)}%`,
          },
          {
            label: '全年開銷',
            value: money(params.monthlyExpense * 12),
            hint: `每月 ${money(params.monthlyExpense)}`,
          },
        ]}
      />

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <div className="min-w-0 space-y-5 lg:col-span-8">
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-title">
                  {chartMode === 'PROJECTION' ? '30 年資產推估' : '退休後資產撐得住嗎'}
                </h2>
                <p className="section-hint">
                  {chartMode === 'PROJECTION'
                    ? params.useInflationAdjusted
                      ? '每年報酬固定，已扣除通膨'
                      : '每年報酬固定，未扣除通膨'
                    : '用隨機的市場漲跌模擬多次，看資產用完的機率'}
                </p>
              </div>
              <div className="segment" role="group" aria-label="推估方式">
                {(
                  [
                    ['PROJECTION', '固定報酬'],
                    ['MONTE_CARLO', '隨機模擬'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setChartMode(mode)}
                    aria-pressed={chartMode === mode}
                    className={cn('segment-item', chartMode === mode && 'segment-item-on')}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="card-body">
              {chartMode === 'PROJECTION' ? (
                <FireProjectionChart data={sim.projections} height={320} />
              ) : (
                <MonteCarloPanel
                  currentNetWorth={sim.currentNetWorth}
                  annualExpense={sim.targets.activeTarget * (params.swr / 100)}
                  annualInvestment={params.monthlyInvestment * 12}
                  expectedAnnualReturn={params.expectedAnnualReturn}
                  inflationRate={params.inflationRate}
                />
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="section-title">股利付得起哪些開銷</h2>
                <p className="section-hint">
                  已達成 {unlocked} 項，共 {sim.milestones.length} 項
                </p>
              </div>
            </div>
            <ul className="card-body grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
              {sim.milestones.map((m) => (
                <li key={m.key}>
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      {m.title}
                    </h3>
                    <span className="num font-num text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      {m.progressPercent}%
                    </span>
                  </div>
                  <Meter
                    percent={m.progressPercent}
                    label={`${m.title}達成率`}
                    tone={m.isUnlocked ? 'bg-up' : 'bg-brand'}
                    className="mt-1.5 h-2"
                  />
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-zinc-400">
                    {m.isUnlocked
                      ? `每月 ${money(m.targetMonthlyAmount)}，已達成`
                      : `每月 ${money(m.targetMonthlyAmount)}，全年還差 ${money(m.remainingAnnual)}`}
                  </p>
                </li>
              ))}
            </ul>
          </section>

          <section className="card card-body">
            <h2 className="section-title">怎麼提早達成</h2>
            <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-slate-600 dark:text-zinc-300">
              <li>
                每月多投入 {money(5000)}，大約提早{' '}
                <strong className="num text-slate-900 dark:text-zinc-100">
                  {sim.accelerators.boostInvestmentAdvanceYears} 年
                </strong>
                。
              </li>
              <li>
                開銷減少 10%，目標少 {money(sim.accelerators.cutExpenseTargetReduced)}，大約提早{' '}
                <strong className="num text-slate-900 dark:text-zinc-100">
                  {sim.accelerators.cutExpenseAdvanceYears} 年
                </strong>
                。
              </li>
              <li>
                {sim.accelerators.coastFirePossible
                  ? '就算從現在起不再投入，靠複利到 60 歲也能達到目標。'
                  : '如果從現在起不再投入，到 60 歲還達不到目標，需要繼續定期投入。'}
              </li>
            </ul>
          </section>
        </div>

        <div className="space-y-5 lg:col-span-4">
          <section className="card">
            <div className="card-header">
              <h2 className="section-title">條件</h2>
              <button type="button" onClick={handleReset} className="btn">
                <RotateCcw className="h-3.5 w-3.5" />
                重設
              </button>
            </div>
            <div className="card-body space-y-6">
              <AmountField
                label="每月開銷"
                value={params.monthlyExpense}
                min={10_000}
                max={200_000}
                step={5_000}
                hint={`全年 ${money(params.monthlyExpense * 12)}`}
                onChange={(v) => updateParam('monthlyExpense', v || 10_000)}
              />
              <AmountField
                label="每月投入"
                value={params.monthlyInvestment}
                min={0}
                max={150_000}
                step={2_000}
                hint={`全年 ${money(params.monthlyInvestment * 12)}`}
                onChange={(v) => updateParam('monthlyInvestment', v)}
              />
              <AmountField
                label="預期年報酬"
                unit="%"
                value={params.expectedAnnualReturn}
                min={3}
                max={15}
                step={0.5}
                hint="美股長期平均約 7–10%（未扣通膨）"
                onChange={(v) => updateParam('expectedAnnualReturn', v || 1)}
              />
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                  <span className="font-semibold text-slate-700 dark:text-zinc-200">每年提領比例</span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400">
                    目標為年開銷 {Number((100 / params.swr).toFixed(1))} 倍
                  </span>
                </div>
                <div className="segment mt-2 flex w-full" role="group" aria-label="每年提領比例">
                  {SWR_PRESETS.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => updateParam('swr', rate)}
                      aria-pressed={params.swr === rate}
                      className={cn(
                        'segment-item flex-1 px-1',
                        params.swr === rate && 'segment-item-on',
                      )}
                    >
                      {rate}%
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <AgeField
                  label="目前年齡"
                  value={params.currentAge ?? 30}
                  min={18}
                  max={80}
                  onChange={(v) => updateParam('currentAge', v || 30)}
                />
                <AgeField
                  label="想退休的年齡"
                  value={params.targetRetirementAge ?? 45}
                  min={25}
                  max={90}
                  onChange={(v) => updateParam('targetRetirementAge', v || 45)}
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-zinc-200">
                <input
                  type="checkbox"
                  checked={params.useInflationAdjusted}
                  onChange={(e) => updateParam('useInflationAdjusted', e.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                扣除每年 {params.inflationRate}% 的通膨
              </label>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="section-title">四種目標</h2>
            </div>
            <ul className="p-2 sm:p-3">
              {FIRE_TYPES.map((t) => {
                const target = targetOf[t.type];
                const progress =
                  target > 0 ? Math.min(100, (sim.currentNetWorth / target) * 100) : 100;
                const selected = params.targetFireType === t.type;
                return (
                  <li key={t.type}>
                    <button
                      type="button"
                      onClick={() => updateParam('targetFireType', t.type)}
                      aria-pressed={selected}
                      className={cn(
                        'w-full rounded-xl px-3 py-2.5 text-left transition-colors',
                        selected
                          ? 'bg-slate-100 dark:bg-zinc-800'
                          : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]',
                      )}
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                          {t.label}
                        </span>
                        <span className="num font-num text-sm font-semibold text-slate-900 dark:text-zinc-100">
                          {money(target)}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-slate-500 dark:text-zinc-400">
                        <span>{t.hint}</span>
                        <span className="num font-num">{progress.toFixed(1)}%</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

function AmountField({
  label,
  unit = 'NT$',
  value,
  min,
  max,
  step,
  hint,
  onChange,
}: {
  label: string;
  unit?: 'NT$' | '%';
  value: number;
  min: number;
  max: number;
  step: number;
  hint?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="whitespace-nowrap text-sm font-semibold text-slate-700 dark:text-zinc-200">
          {label}
        </span>
        <span className="flex items-center gap-1.5 text-sm text-slate-500 dark:text-zinc-400">
          {unit === 'NT$' && unit}
          <input
            type="number"
            inputMode="decimal"
            aria-label={label}
            value={value}
            min={min}
            step={step}
            onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
            className={cn('input num px-2 py-1 text-right font-num', unit === '%' ? 'w-20' : 'w-24')}
          />
          {unit === '%' && unit}
        </span>
      </div>
      <input
        type="range"
        aria-label={`${label}滑桿`}
        min={min}
        max={max}
        step={step}
        value={Math.min(max, value)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-2 w-full cursor-pointer accent-brand dark:accent-[#7c9bff]"
      />
      {hint && <p className="text-xs text-slate-500 dark:text-zinc-400">{hint}</p>}
    </div>
  );
}

function AgeField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-slate-600 dark:text-zinc-300">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="input num py-1.5 text-right font-num"
      />
    </label>
  );
}
