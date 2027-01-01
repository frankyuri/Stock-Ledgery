import { useState } from 'react';
import { cn } from '@/lib/cn';
import type { CorrelationMatrixResult, CorrelationPair } from '@/lib/correlationAnalytics';

const signed = (v: number) => (v >= 0 ? `+${v.toFixed(2)}` : v.toFixed(2));
const shortName = (s: string) => s.replace(/\.TWO?$/, '');

function describe(v: number) {
  if (v >= 0.75) return '幾乎同漲同跌，放在一起沒有分散效果';
  if (v >= 0.45) return '常常一起漲跌，多半是同產業或同市場';
  if (v >= 0.2) return '有一點連動';
  if (v >= -0.2) return '走勢各自獨立，分散效果好';
  return '方向相反，可以互相緩衝';
}

/** 橘色 = 同向，藍色 = 反向，越深關係越強；接近 0 時幾乎沒有顏色 */
function cellStyle(v: number) {
  const alpha = Math.min(0.95, Math.abs(v) * 1.05);
  return { backgroundColor: v >= 0 ? `rgb(190 78 22 / ${alpha})` : `rgb(28 69 207 / ${alpha})` };
}

export function CorrelationHeatmap({ data }: { data: CorrelationMatrixResult }) {
  const { symbols, matrix, highRiskPairs, hedgingPairs, averageCorrelation } = data;
  const [active, setActive] = useState<{ a: string; b: string; v: number } | null>(null);

  if (symbols.length < 2) {
    return (
      <p className="py-10 text-center text-sm text-slate-500 dark:text-zinc-400">
        至少要有兩檔持股才能比較連動程度。
      </p>
    );
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-max border-separate border-spacing-0.5 text-center">
            <thead>
              <tr>
                <th className="w-16" aria-label="標的" />
                {symbols.map((s) => (
                  <th
                    key={s}
                    scope="col"
                    className="px-1 pb-1 text-xs font-semibold text-slate-600 dark:text-zinc-300"
                  >
                    {shortName(s)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {symbols.map((row, i) => (
                <tr key={row}>
                  <th
                    scope="row"
                    className="whitespace-nowrap pr-2 text-left text-xs font-semibold text-slate-600 dark:text-zinc-300"
                  >
                    {shortName(row)}
                  </th>
                  {symbols.map((col, j) => {
                    const v = matrix[i][j];
                    if (i === j) {
                      return (
                        <td
                          key={col}
                          className="h-11 min-w-[3.25rem] text-xs text-slate-400 dark:text-zinc-600"
                        >
                          —
                        </td>
                      );
                    }
                    return (
                      <td
                        key={col}
                        style={cellStyle(v)}
                        title={`${row} 與 ${col}：${signed(v)}`}
                        onMouseEnter={() => setActive({ a: row, b: col, v })}
                        onMouseLeave={() => setActive(null)}
                        onClick={() => setActive({ a: row, b: col, v })}
                        className={cn(
                          'num h-11 min-w-[3.25rem] font-num text-xs font-medium dark:text-white',
                          Math.abs(v) > 0.62 ? 'text-white' : 'text-slate-900',
                        )}
                      >
                        {signed(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p
          className="mt-3 min-h-[1.5rem] text-sm text-slate-600 dark:text-zinc-400"
          aria-live="polite"
        >
          {active
            ? `${shortName(active.a)} 與 ${shortName(active.b)}：${signed(active.v)}，${describe(active.v)}`
            : '橘色代表同漲同跌，藍色代表方向相反，顏色越深關係越強。'}
        </p>
      </div>

      <div className="space-y-6">
        <div>
          <p className="label-caps">平均相關係數</p>
          <p className="num mt-1 font-num text-2xl font-semibold text-slate-900 dark:text-zinc-100">
            {signed(averageCorrelation)}
          </p>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-zinc-400">
            {describe(averageCorrelation)}
          </p>
        </div>
        <PairList title="最同步" pairs={highRiskPairs} empty="沒有高於 0.75 的組合。" />
        <PairList title="最能分散" pairs={hedgingPairs} empty="沒有走勢獨立或相反的組合。" />
      </div>
    </div>
  );
}

function PairList({
  title,
  pairs,
  empty,
}: {
  title: string;
  pairs: CorrelationPair[];
  empty: string;
}) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{title}</h3>
      {pairs.length === 0 ? (
        <p className="mt-1.5 text-sm text-slate-500 dark:text-zinc-400">{empty}</p>
      ) : (
        <ul className="mt-1.5 divide-y divide-slate-100 text-sm dark:divide-zinc-800">
          {pairs.slice(0, 3).map((p) => (
            <li key={`${p.symbolA}-${p.symbolB}`} className="flex justify-between gap-3 py-1.5">
              <span className="text-slate-700 dark:text-zinc-300">
                {shortName(p.symbolA)} 與 {shortName(p.symbolB)}
              </span>
              <span className="num font-num font-semibold text-slate-900 dark:text-zinc-100">
                {signed(p.correlation)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
