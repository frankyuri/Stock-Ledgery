import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: (error: Error, reset: () => void) => ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (import.meta.env.DEV) {
      console.error('[ErrorBoundary]', error, info.componentStack);
    }
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    if (this.props.fallback) {
      return this.props.fallback(error, this.reset);
    }

    const isChunkError =
      error.message?.includes('dynamically imported module') ||
      error.message?.includes('Failed to fetch dynamically imported') ||
      error.message?.includes('Loading chunk');

    if (isChunkError) {
      return (
        <Shell title="Stocktify 有新版本" hint="你開著的是舊版，重新整理就會換成新的，帳本不受影響。">
          <button type="button" onClick={() => window.location.reload()} className="btn btn-primary">
            重新整理
          </button>
        </Shell>
      );
    }

    return (
      <Shell
        title="這個畫面出了錯"
        hint="帳本沒有受影響。先按重試，還是不行就重新整理。"
        detail={error.message}
      >
        <button type="button" onClick={this.reset} className="btn">
          重試
        </button>
        <button type="button" onClick={() => window.location.reload()} className="btn btn-primary">
          重新整理
        </button>
      </Shell>
    );
  }
}

function Shell({
  title,
  hint,
  detail,
  children,
}: {
  title: string;
  hint: string;
  detail?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4" role="alert">
      <div className="w-full max-w-md text-center">
        <h2 className="page-title">{title}</h2>
        <p className="page-hint">{hint}</p>
        <div className="mt-6 flex justify-center gap-2">{children}</div>
        {detail && (
          <details className="mt-6 text-left text-xs text-slate-500 dark:text-zinc-400">
            <summary className="cursor-pointer">錯誤內容</summary>
            <pre className="mt-2 max-h-32 overflow-auto rounded-xl bg-slate-900/[0.05] p-3 dark:bg-white/[0.06]">
              {detail}
            </pre>
          </details>
        )}
      </div>
    </div>
  );
}
