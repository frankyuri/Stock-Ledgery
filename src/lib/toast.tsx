import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

export type ToastTone = 'info' | 'success' | 'error' | 'warning';

export interface Toast {
  id: string;
  tone: ToastTone;
  message: string;
}

interface ToastContextValue {
  push: (tone: ToastTone, message: string) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
  warning: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_MARK: Record<ToastTone, string> = {
  info: 'bg-brand',
  success: 'bg-up',
  error: 'bg-down',
  warning: 'bg-amber-500',
};

const TONE_LABEL: Record<ToastTone, string> = {
  info: '',
  success: '',
  error: '錯誤：',
  warning: '注意：',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef<Map<string, number>>(new Map());

  const dismiss = useCallback((id: string) => {
    setToasts((arr) => arr.filter((t) => t.id !== id));
    const handle = timers.current.get(id);
    if (handle) {
      window.clearTimeout(handle);
      timers.current.delete(id);
    }
  }, []);

  const push = useCallback(
    (tone: ToastTone, message: string) => {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      setToasts((arr) => [...arr, { id, tone, message }]);
      // 錯誤通常比較長，也需要時間處理
      const handle = window.setTimeout(
        () => dismiss(id),
        tone === 'error' || tone === 'warning' ? 8000 : 4200,
      );
      timers.current.set(id, handle);
    },
    [dismiss],
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((h) => window.clearTimeout(h));
      map.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      push,
      success: (m) => push('success', m),
      error: (m) => push('error', m),
      info: (m) => push('info', m),
      warning: (m) => push('warning', m),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 top-[max(1rem,env(safe-area-inset-top,0px))] z-[100] flex w-[min(92vw,360px)] flex-col gap-2.5"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-slate-200 bg-white py-2.5 pl-4 pr-2 text-sm text-slate-900 shadow-pop dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          >
            <span aria-hidden className={cn('h-6 w-[3px] shrink-0 rounded-full', TONE_MARK[t.tone])} />
            <span className="min-w-0 flex-1 leading-snug">
              <span className="sr-only">{TONE_LABEL[t.tone]}</span>
              {t.message}
            </span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="btn-icon h-8 w-8"
              aria-label="關閉訊息"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      push: (_, m) => console.warn('[toast: no provider]', m),
      success: (m) => console.warn('[toast: no provider]', m),
      error: (m) => console.warn('[toast: no provider]', m),
      info: (m) => console.warn('[toast: no provider]', m),
      warning: (m) => console.warn('[toast: no provider]', m),
    };
  }
  return ctx;
}
