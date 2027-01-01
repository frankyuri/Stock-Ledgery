import { useMemo, useState } from 'react';
import { Meter } from '@/components/ui/Meter';
import {
  ETF_CONSTITUENTS_DATABASE,
  calculateEtfOverlap,
  calculatePortfolioUnderlyingExposures,
} from '@/lib/etfExposure';

const ETFS = Object.values(ETF_CONSTITUENTS_DATABASE);

/** 把 ETF 拆回成分股，看單一公司實際占多少 */
export function EtfExposureCard({
  holdings,
}: {
  holdings: { symbol: string; name: string; marketValue: number }[];
}) {
  const [a, setA] = useState('0050.TW');
  const [b, setB] = useState('006208.TW');
  const exposures = useMemo(() => calculatePortfolioUnderlyingExposures(holdings), [holdings]);
  const overlap = useMemo(() => calculateEtfOverlap(a, b), [a, b]);
  const max = exposures[0]?.totalEffectiveWeight || 1;

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="section-title">拆開 ETF 後的實際比重</h2>
          <p className="section-hint">
            把 ETF 裡的成分股和直接持有的合併計算。成分股用內建的前十大概略比重，會和最新公告有落差
          </p>
        </div>
      </div>
      <div className="grid gap-8 p-4 sm:p-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <ol className="min-w-0 space-y-4">
          {exposures.slice(0, 8).map((e) => (
            <li key={e.symbol}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  <span className="font-semibold text-slate-900 dark:text-zinc-100">
                    {e.symbol}
                  </span>
                  <span className="ml-2 text-slate-500 dark:text-zinc-400">{e.name}</span>
                </span>
                <span className="num shrink-0 font-num font-semibold text-slate-900 dark:text-zinc-100">
                  {e.totalEffectiveWeight}%
                </span>
              </div>
              <Meter
                percent={(e.totalEffectiveWeight / max) * 100}
                label={`${e.symbol} 實際比重`}
                className="mt-1.5"
              />
              {e.etfIndirectWeight > 0 && (
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                  直接持有 {e.directWeight}%，透過{' '}
                  {e.heldViaEtfs.map((x) => x.etfSymbol).join('、')} 持有 {e.etfIndirectWeight}%
                </p>
              )}
            </li>
          ))}
        </ol>

        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
            兩檔 ETF 有多像
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
            重疊很高時，持有一檔就夠了
          </p>
          <div className="mt-3 grid gap-2">
            <EtfSelect label="第一檔 ETF" value={a} onChange={setA} />
            <EtfSelect label="第二檔 ETF" value={b} onChange={setB} />
          </div>
          {a === b ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-zinc-400">請選兩檔不同的 ETF。</p>
          ) : (
            overlap && (
              <div className="mt-4">
                <p className="num font-num text-3xl font-semibold text-slate-900 dark:text-zinc-100">
                  {overlap.overlapPercentage}%
                </p>
                <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
                  {overlap.overlapPercentage > 80
                    ? '成分股幾乎相同，擇一即可。'
                    : overlap.overlapPercentage > 40
                      ? '主要的權值股重複。'
                      : '前十大重疊不多，可以互補。'}
                </p>
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
}

function EtfSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="input"
    >
      {ETFS.map((e) => (
        <option key={e.symbol} value={e.symbol}>
          {e.symbol.replace('.TW', '')} {e.name}
        </option>
      ))}
    </select>
  );
}
