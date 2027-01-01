import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useDebouncedValue } from '@/lib/hooks/useDebouncedValue';
import { useTickerSearch } from '@/lib/hooks/useTickerSearch';
import { cn } from '@/lib/cn';
import type { SearchResult } from '@/types/stock';

interface Props {
  value: string;
  onChange: (raw: string) => void;
  onSelect?: (result: SearchResult) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}

export function SymbolSearchInput({
  value,
  onChange,
  onSelect,
  placeholder = '代號或名稱，例如 2330、台積電、AAPL',
  className,
  autoFocus,
  disabled,
}: Props) {
  const [query, setQuery] = useState(value);
  const debounced = useDebouncedValue(query.trim());
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    setQuery(value);
  }, [value]);

  const { data: results = [], isFetching } = useTickerSearch(query);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (!wrapperRef.current) return;
      if (!wrapperRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', handleClick);
    return () => document.removeEventListener('pointerdown', handleClick);
  }, []);

  useEffect(() => {
    setActiveIdx(0);
  }, [results]);

  const showDropdown = open && debounced.length >= 1 && (isFetching || results.length > 0);

  function commit(r: SearchResult) {
    onChange(r.symbol);
    setQuery(r.symbol);
    setOpen(false);
    onSelect?.(r);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!showDropdown || results.length === 0) {
      if (e.key === 'Enter') {
        const raw = query.trim().toUpperCase();
        if (raw && raw !== value) onChange(raw);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commit(results[activeIdx]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  const help = useMemo(() => {
    if (!debounced) return null;
    if (isFetching) return '搜尋中…';
    if (results.length === 0) return `找不到「${debounced}」`;
    return null;
  }, [debounced, isFetching, results.length]);

  return (
    <div ref={wrapperRef} className={cn('relative', className)}>
      <input
        value={query}
        onChange={(e) => {
          const v = e.target.value.toUpperCase();
          setQuery(v);
          onChange(v);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoFocus={autoFocus}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={showDropdown}
        aria-controls={listId}
        aria-autocomplete="list"
        className="input"
      />

      {showDropdown && (
        <div
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-72 overflow-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-pop dark:border-zinc-700 dark:bg-zinc-900"
        >
          {help ? (
            <p className="px-3 py-2.5 text-sm text-slate-500 dark:text-zinc-400">{help}</p>
          ) : (
            results.map((r, i) => (
              <button
                key={r.symbol}
                type="button"
                role="option"
                aria-selected={i === activeIdx}
                onMouseEnter={() => setActiveIdx(i)}
                onClick={() => commit(r)}
                className={cn(
                  'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left',
                  i === activeIdx && 'bg-slate-100 dark:bg-zinc-800',
                )}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    {r.symbol}
                  </p>
                  <p className="truncate text-xs text-slate-500 dark:text-zinc-400">{r.name}</p>
                </div>
                <span className="shrink-0 text-xs text-slate-500 dark:text-zinc-400">
                  {r.exchange}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
