import { Meter } from '@/components/ui/Meter';
import type { PortfolioHealthScore } from '@/lib/correlationAnalytics';

const PILLARS = [
  { key: 'diversification', label: '分散程度', hint: '檔數、單一持股比重、連動性' },
  { key: 'riskControl', label: '波動控制', hint: '最大回撤與年化波動' },
  { key: 'efficiency', label: '報酬效率', hint: '夏普值與 Beta' },
  { key: 'resilience', label: '抗跌能力', hint: '壓力測試與前三大持股比重' },
] as const;

/** 把分散、波動、報酬、抗跌四項合成一個分數，並列出原因 */
export function HealthDiagnosticsCard({ health }: { health: PortfolioHealthScore }) {
  const { overallScore, gradeTitle, pillars, strengths, warnings, recommendations } = health;

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="section-title">投組健檢</h2>
          <p className="section-hint">由下面四項加權而成，用來找出弱點，不代表未來表現</p>
        </div>
      </div>
      <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
        <div>
          <p className="font-num text-5xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            {overallScore}
            <span className="ml-1.5 text-base font-normal text-slate-500 dark:text-zinc-400">
              / 100
            </span>
          </p>
          <p className="mt-2 text-sm font-semibold text-slate-700 dark:text-zinc-300">
            {gradeTitle}
          </p>
        </div>
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {PILLARS.map((p) => (
            <div key={p.key}>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-sm font-semibold text-slate-800 dark:text-zinc-200">
                  {p.label}
                </dt>
                <dd className="num font-num text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  {pillars[p.key]}
                </dd>
              </div>
              <Meter percent={pillars[p.key]} label={p.label} className="mt-1.5" />
              <dd className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{p.hint}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="grid gap-6 border-t border-slate-200/80 p-4 dark:border-zinc-800 sm:p-6 md:grid-cols-3">
        <Notes title="做得好的地方" items={strengths} />
        <Notes title="需要留意" items={warnings} empty="目前沒有明顯的弱點。" />
        <Notes title="可以考慮" items={recommendations} />
      </div>
    </section>
  );
}

function Notes({ title, items, empty }: { title: string; items: string[]; empty?: string }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{title}</h3>
      <ul className="mt-2 space-y-2 text-sm leading-relaxed text-slate-600 dark:text-zinc-400">
        {items.length > 0 ? items.map((t) => <li key={t}>{t}</li>) : <li>{empty}</li>}
      </ul>
    </div>
  );
}
