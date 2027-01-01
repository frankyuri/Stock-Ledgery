import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Search,
  Menu,
  Sun,
  Moon,
  Plus,
  Check,
  LogOut,
  Settings,
  X,
  ZoomIn,
  Sparkles,
} from 'lucide-react';
import { useTickerSearch } from '@/lib/hooks/useTickerSearch';
import { useAuthStore } from '@/store/useAuthStore';
import { useStockStore } from '@/store/useStockStore';
import { useTheme } from '@/lib/theme';
import { useDisplayScale } from '@/lib/displayScale';
import { useToast } from '@/lib/toast';
import { CLOUD_ENABLED } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { useTwMarket } from '@/lib/hooks/useTwMarket';
import { getTaiwanMarketStatus, getUSMarketStatus } from '@/lib/marketStatus';
import { QuickTradeModal } from '@/components/modals/QuickTradeModal';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';

interface HeaderProps {
  onMenuClick?: () => void;
}

export function Header({ onMenuClick }: HeaderProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scaleMenuOpen, setScaleMenuOpen] = useState(false);
  const [tradeModalOpen, setTradeModalOpen] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const scaleMenuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const toast = useToast();
  const { theme, toggle } = useTheme();
  const { scale, setScale, scaleOptions } = useDisplayScale();

  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const watchlist = useStockStore((s) => s.watchlist);
  const addToWatchlist = useStockStore((s) => s.addToWatchlist);
  const isDemo = useStockStore((s) => s.isDemo);
  const loadDemoData = useStockStore((s) => s.loadDemoData);
  const transactions = useStockStore((s) => s.transactions);

  const { data: results = [] } = useTickerSearch(query);

  const twMarket = useTwMarket();
  const markets = [
    { name: '台股', ...getTaiwanMarketStatus(twMarket?.data.holidays) },
    { name: '美股', ...getUSMarketStatus() },
  ];

  // Close menus when clicking outside
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
      if (!scaleMenuRef.current?.contains(e.target as Node)) setScaleMenuOpen(false);
    }
    document.addEventListener('pointerdown', onClick);
    return () => document.removeEventListener('pointerdown', onClick);
  }, []);

  // Global hotkeys: Ctrl+K or / to search, T to trade (when not in input)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      const isInput = activeTag === 'input' || activeTag === 'textarea';

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setOpen(true);
      } else if (e.key === '/' && !isInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setOpen(true);
      } else if (e.key.toLowerCase() === 't' && !isInput && !tradeModalOpen) {
        e.preventDefault();
        setTradeModalOpen(true);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [tradeModalOpen]);

  function goto(symbol: string) {
    setOpen(false);
    setQuery('');
    navigate(`/stock/${encodeURIComponent(symbol)}`);
  }

  return (
    <>
      <header className="sticky top-0 z-20 box-content flex h-14 shrink-0 items-center justify-between gap-2 bg-canvas px-3.5 pt-safe sm:gap-4 sm:px-5 md:h-16 md:px-8">
        <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
          {onMenuClick && (
            <button
              type="button"
              onClick={onMenuClick}
              className="btn-icon -ml-2 md:hidden"
              aria-label="開啟選單"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}

          {/* Global Search Bar */}
          <div ref={wrapRef} className="min-w-0 max-w-md flex-1 md:relative">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 sm:left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                value={query}
                onFocus={() => setOpen(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && results[0]) goto(results[0].symbol);
                  if (e.key === 'Escape') setOpen(false);
                }}
                aria-label="搜尋代號或名稱"
                placeholder="搜尋代號或名稱"
                className="w-full min-w-0 rounded-xl border border-transparent bg-white py-2 pl-8 pr-7 text-xs text-slate-900 transition-colors placeholder:text-slate-500 hover:border-slate-200 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:hover:border-zinc-700 dark:focus:border-blue-400 sm:pl-9 sm:pr-14"
              />

              {/* Shortcut badge / Clear button */}
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {query ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : (
                  <kbd className="hidden xl:inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-500 dark:bg-zinc-800 dark:text-zinc-400">
                    /
                  </kbd>
                )}
              </div>
            </div>

            {/* 搜尋結果：手機上與頁首同寬，名稱才放得下 */}
            {open && query && results.length > 0 && (
              <ul className="absolute left-3.5 right-3.5 top-full max-h-72 overflow-y-auto overflow-x-hidden md:left-0 md:right-0 md:mt-1.5 md:min-w-[22rem] rounded-2xl border border-slate-200 bg-white p-1 shadow-pop dark:border-zinc-700 dark:bg-zinc-900">
                {results.map((r) => {
                  const inList = watchlist.includes(r.symbol);
                  return (
                    <li
                      key={r.symbol}
                      className="flex items-center justify-between gap-2 border-b border-slate-100 px-2 last:border-0 dark:border-zinc-800/60"
                    >
                      <button
                        type="button"
                        onClick={() => goto(r.symbol)}
                        className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 transition hover:bg-slate-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
                      >
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className="shrink-0 font-bold text-slate-900 dark:text-zinc-100">
                            {r.symbol}
                          </span>
                          <span className="truncate text-slate-500 dark:text-zinc-400">{r.name}</span>
                        </span>
                        <span className="chip shrink-0 text-[10px]">{r.exchange}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (inList) return;
                          addToWatchlist(r.symbol);
                          toast.success(`已加入自選：${r.symbol}`);
                        }}
                        disabled={inList}
                        title={inList ? '已在自選清單' : '加入自選清單'}
                        className={cn(
                          'mr-1.5 flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium transition',
                          inList
                            ? 'cursor-not-allowed text-slate-400 dark:text-zinc-600'
                            : 'bg-blue-50 text-blue-600 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-400',
                        )}
                      >
                        {inList ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                        {inList ? '已自選' : '自選'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Right Action Area */}
        <div className="flex items-center gap-1.5 sm:gap-2 md:gap-2.5 shrink-0">
          <div className="hidden items-center gap-4 pr-2 min-[1400px]:flex">
            {markets.map((m) => (
              <p
                key={m.name}
                className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-slate-700 dark:text-zinc-300"
              >
                <span
                  aria-hidden
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    m.isOpen ? 'bg-up' : 'bg-slate-400 dark:bg-zinc-500',
                  )}
                />
                {m.name}
                <span className="font-normal text-slate-500 dark:text-zinc-400">{m.statusText}</span>
              </p>
            ))}
          </div>

          {/* Quick Trade Button */}
          <button
            type="button"
            onClick={() => setTradeModalOpen(true)}
            className="btn btn-primary shrink-0 px-2.5 sm:px-3.5"
            title="快速記帳 (快捷鍵 T)"
            aria-label="快速記帳"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">記帳</span>
          </button>

          {/* Currency Toggle (TWD / USD) */}
          <div className="hidden md:inline-flex">
            <CurrencyToggle />
          </div>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggle}
            className="btn-icon"
            title={theme === 'dark' ? '切換淺色模式' : '切換深色模式'}
            aria-label="切換主題"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {/* Display Scale Dropdown (Desktop/Tablet only) */}
          <div ref={scaleMenuRef} className="relative hidden lg:block">
            <button
              type="button"
              onClick={() => setScaleMenuOpen((v) => !v)}
              className="btn-icon num w-auto gap-1.5 px-2 text-xs font-medium"
              title="介面顯示縮放比例"
              aria-label="介面顯示縮放比例"
            >
              <ZoomIn className="h-4 w-4" />
              <span className="hidden font-num xl:inline">{scale}</span>
            </button>

            {scaleMenuOpen && (
              <div className="absolute right-0 top-full z-30 mt-1.5 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-pop dark:border-zinc-700 dark:bg-zinc-900">
                <div className="px-3.5 pb-1 pt-3 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  介面顯示比例
                </div>
                <div className="py-1">
                  {scaleOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setScale(opt.value);
                        setScaleMenuOpen(false);
                        toast.info(`介面比例改為 ${opt.value}`);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between px-3.5 py-2 text-left text-xs transition',
                        scale === opt.value
                          ? 'bg-blue-50 font-bold text-blue-600 dark:bg-blue-950/40 dark:text-blue-400'
                          : 'text-slate-700 hover:bg-slate-50 dark:text-zinc-300 dark:hover:bg-zinc-800',
                      )}
                    >
                      <div className="flex items-center gap-2">
                        {scale === opt.value ? (
                          <Check className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                        ) : (
                          <div className="w-3.5" />
                        )}
                        <span>{opt.label}</span>
                      </div>
                      <span className="text-[11px] font-normal text-slate-400 dark:text-zinc-500">
                        {opt.desc}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* User Account / Login */}
          {user ? (
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 sm:gap-2 rounded-lg border border-slate-200 bg-white py-1 pl-1 pr-1 sm:pr-2.5 text-xs shadow-xs transition hover:bg-slate-50 dark:border-zinc-700/80 dark:bg-zinc-800 dark:hover:bg-zinc-700"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-slate-900 text-[11px] font-bold text-white dark:bg-zinc-100 dark:text-zinc-900">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden sm:inline font-semibold text-slate-800 dark:text-zinc-200 max-w-[100px] truncate">
                  {user.name}
                </span>
              </button>

              {menuOpen && (
                <div className="absolute right-0 top-full z-30 mt-1.5 w-60 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-pop dark:border-zinc-700 dark:bg-zinc-900">
                  <div className="border-b border-slate-100 px-4 py-3 dark:border-zinc-800">
                    <p className="text-xs font-bold text-slate-900 dark:text-zinc-100 truncate">{user.name}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400 truncate">{user.email}</p>
                    <p className="mt-1.5 text-[11px] text-slate-400 dark:text-zinc-500 flex items-center gap-1.5">
                      LINE:
                      {user.lineDisplayName ? (
                        <span className="text-[#06C755] font-semibold truncate">{user.lineDisplayName}</span>
                      ) : (
                        <span>未綁定</span>
                      )}
                    </p>
                  </div>
                  <Link
                    to="/settings/line"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <Settings className="h-3.5 w-3.5 text-slate-400 dark:text-zinc-500" />
                    通知設定
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      logout();
                      setMenuOpen(false);
                      navigate('/login');
                    }}
                    className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs text-rose-600 hover:bg-slate-50 dark:text-rose-400 dark:hover:bg-zinc-800 border-t border-slate-100 dark:border-zinc-800"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    登出帳號
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              {!isDemo && transactions.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (loadDemoData()) toast.success('已載入示範帳本');
                  }}
                  className="hidden items-center gap-1.5 whitespace-nowrap rounded-xl bg-brand/10 px-3 py-2 text-xs font-semibold text-brand transition-colors hover:bg-brand/[0.16] lg:inline-flex"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>體驗示範帳本</span>
                </button>
              )}
              {CLOUD_ENABLED && (
                <>
                  <Link to="/login" className="btn hidden sm:inline-flex">
                    登入
                  </Link>
                  <Link to="/register" className="btn hidden xl:inline-flex">
                    註冊
                  </Link>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Global Quick Trade Modal */}
      <QuickTradeModal
        isOpen={tradeModalOpen}
        onClose={() => setTradeModalOpen(false)}
      />
    </>
  );
}
