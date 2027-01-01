import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { PortfolioValuation } from '@/lib/portfolioValue';
import { formatPercent, formatTotal } from '@/lib/format';
import { cn } from '@/lib/cn';

export interface HeroStat {
  label: string;
  /** 已換算成 valuation.base 的金額 */
  value: number;
  percent?: number;
  hint?: ReactNode;
}

const SHADES = [1, 0.74, 0.55, 0.42, 0.32];
const REST_SHADE = 0.2;

/** 群青底上的漲跌色：一般的綠與紅在這個底色對比不足 */
function toneOnHero(value: number): string {
  if (value > 0) return 'text-[#8ff0c4]';
  if (value < 0) return 'text-[#ffb9b0]';
  return 'text-white';
}

/** 投組主面板：總市值、今日變動與各部位份量 */
export function PortfolioHero({
  valuation,
  stats,
}: {
  valuation: PortfolioValuation;
  stats: HeroStat[];
}) {
  const { base, totalValue, totalCost, dayChange, dayChangePercent, holdings } = valuation;
  const top = holdings.slice(0, SHADES.length);
  const rest = holdings.slice(SHADES.length);
  const restWeight = rest.reduce((s, h) => s + h.weight, 0);
  const segments = [
    ...top.map((h, i) => ({ key: h.symbol, weight: h.weight, shade: SHADES[i], name: h.name })),
    ...(rest.length > 0
      ? [{ key: `其他 ${rest.length} 檔`, weight: restWeight, shade: REST_SHADE, name: '' }]
      : []),
  ];

  return (
    <section className="overflow-hidden rounded-2xl bg-hero p-5 text-white sm:p-7">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-white/75">持股總市值</h2>
          <p className="num mt-1.5 font-num text-[2.125rem] font-semibold leading-none sm:text-[2.75rem]">
            {formatTotal(totalValue, base)}
          </p>
          <p className="num mt-3 font-num text-sm font-semibold">
            <span className={toneOnHero(dayChange)}>
              {formatTotal(dayChange, base, true)}（{formatPercent(dayChangePercent)}）
            </span>
            <span className="ml-1.5 font-normal text-white/75">
              今日 · 成本 {formatTotal(totalCost, base)}
            </span>
          </p>
        </div>

        <dl className="grid w-full gap-y-2.5 border-t border-white/15 pt-4 sm:w-auto sm:grow sm:grid-cols-[repeat(3,auto)] sm:gap-x-5 sm:border-t-0 sm:pt-0 xl:grow-0">
          {stats.map((s) => (
            <div
              key={s.label}
              className="flex min-w-0 items-baseline justify-between gap-3 whitespace-nowrap sm:block sm:border-l sm:border-white/20 sm:pl-4"
            >
              <dt className="text-xs text-white/75">{s.label}</dt>
              <dd className="min-w-0 text-right sm:mt-1 sm:text-left">
                <span className={cn('num font-num text-base font-semibold', toneOnHero(s.value))}>
                  {formatTotal(s.value, base, true)}
                </span>
                {(s.percent != null || s.hint) && (
                  <span className="num ml-2 font-num text-xs text-white/75 sm:ml-0 sm:block">
                    {s.percent != null ? formatPercent(s.percent) : s.hint}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {totalValue > 0 && (
        <div className="mt-6">
          <div className="flex h-9 gap-[3px]" role="img" aria-label="各部位市值佔比">
            {segments.map((s) => (
              <div
                key={s.key}
                className="ticks min-w-[3px]"
                style={{ flex: `${s.weight} 1 0`, backgroundColor: `rgb(255 255 255 / ${s.shade})` }}
                title={`${s.key} ${s.weight.toFixed(1)}%`}
              />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
            {segments.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span
                  className="h-3 w-[3px]"
                  style={{ backgroundColor: `rgb(255 255 255 / ${s.shade})` }}
                  aria-hidden
                />
                {s.name ? (
                  <Link
                    to={`/stock/${encodeURIComponent(s.key)}`}
                    className="font-semibold hover:underline focus-visible:outline-white"
                  >
                    {s.key}
                  </Link>
                ) : (
                  <span className="font-semibold">{s.key}</span>
                )}
                <span className="num font-num text-white/75">{s.weight.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
