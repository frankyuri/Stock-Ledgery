import { useMemo, useState } from 'react';
import { formatTotal } from '@/lib/format';
import { HISTORICAL_SCENARIOS, evaluateStressScenario } from '@/lib/stressTesting';

interface Props {
  holdings: { symbol: string; name: string; marketValue: number; beta?: number }[];
  base: string;
}

/** 假設歷史上的大跌重演，依各持股的 Beta 推估損失 */
export function StressTestCard({ holdings, base }: Props) {
  const [id, setId] = useState(HISTORICAL_SCENARIOS[0].id);
  const scenario = HISTORICAL_SCENARIOS.find((s) => s.id === id) ?? HISTORICAL_SCENARIOS[0];
  const result = useMemo(() => evaluateStressScenario(scenario, holdings), [scenario, holdings]);

  return (
    <section className="card">
      <div className="card-header flex-wrap">
        <div>
          <h2 className="section-title">壓力測試</h2>
          <p className="section-hint">如果歷史上的重大下跌重演，目前的部位大約會跌多少</p>
        </div>
        <select
          value={id}
          onChange={(e) => setId(e.target.value)}
          aria-label="選擇歷史事件"
          className="input w-auto"
        >
          {HISTORICAL_SCENARIOS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
        <div>
          <p className="label-caps">預估損失</p>
          <p className="num mt-1 font-num text-3xl font-semibold text-down">
            {result.portfolioLossPct}%
          </p>
          <p className="num mt-1 font-num text-sm font-semibold text-slate-800 dark:text-zinc-200">
            {formatTotal(result.portfolioLossAmount, base)}
          </p>
          <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">{result.resilienceDesc}</p>
        </div>
        <div>
          <p className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
            {scenario.period}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-zinc-400">
            {scenario.description}
          </p>
          <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
            {(
              [
                ['美股大盤', scenario.marketImpact.usMarket],
                ['台股大盤', scenario.marketImpact.twMarket],
                ['科技股', scenario.marketImpact.techSector],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex items-baseline gap-2">
                <dt className="text-slate-500 dark:text-zinc-400">{label}</dt>
                <dd className="num font-num font-semibold text-slate-900 dark:text-zinc-100">
                  {value}%
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      <div className="overflow-x-auto border-t border-slate-200/80 dark:border-zinc-800">
        <table className="table">
          <thead>
            <tr>
              <th>標的</th>
              <th className="text-right">占投組</th>
              <th className="text-right">Beta</th>
              <th className="text-right">預估跌幅</th>
              <th className="text-right">預估損失（{base}）</th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((item) => (
              <tr key={item.symbol}>
                <td>
                  <span className="font-semibold text-slate-900 dark:text-zinc-100">
                    {item.symbol}
                  </span>
                  <span className="block max-w-[14rem] truncate text-xs text-slate-500 dark:text-zinc-400">
                    {item.name}
                  </span>
                </td>
                <td className="text-right">{item.weight}%</td>
                <td className="text-right">{item.beta}</td>
                <td className="text-right font-semibold text-down">{item.estimatedReturnPct}%</td>
                <td className="text-right font-semibold">
                  {formatTotal(item.estimatedLossAmount, base)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
