import { cn } from '@/lib/cn';
import type { Resolution } from '@/types/stock';

const OPTIONS: [Resolution, string][] = [
  ['1D', '日K'],
  ['1W', '週K'],
  ['1M', '月K'],
];

export function ResolutionSegment({
  value,
  onChange,
}: {
  value: Resolution;
  onChange: (r: Resolution) => void;
}) {
  return (
    <div className="segment shrink-0" role="group" aria-label="K 線週期">
      {OPTIONS.map(([r, label]) => (
        <button
          key={r}
          type="button"
          aria-pressed={value === r}
          onClick={() => onChange(r)}
          className={cn('segment-item', value === r && 'segment-item-on')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
