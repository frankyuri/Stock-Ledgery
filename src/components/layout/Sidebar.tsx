import { Link, NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  TrendingUp,
  PieChart,
  Briefcase,
  ArrowLeftRight,
  Layers,
  Bell,
  Database,
  X,
  Coins,
  Activity,
  Flame,
  Scale,
  Receipt,
  Sun,
  Moon,
  LogOut,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { CLOUD_ENABLED } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { LogoMark } from '@/components/ui/LogoMark';
import { useStockStore } from '@/store/useStockStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useTheme } from '@/lib/theme';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';
import { usePWAInstall } from '@/lib/hooks/usePWAInstall';
import { InstallPromptModal } from '@/components/pwa/InstallPromptModal';
import { version as APP_VERSION } from '../../../package.json';

interface Props {
  open?: boolean;
  onClose?: () => void;
}

export function Sidebar({ open = false, onClose }: Props) {
  const selectedSymbol = useStockStore((s) => s.selectedSymbol);
  const holdings = useStockStore((s) => s.holdings);
  const transactions = useStockStore((s) => s.transactions);
  const watchlist = useStockStore((s) => s.watchlist);
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const { theme, toggle: toggleTheme } = useTheme();

  const {
    isInstalled,
    isIOS,
    isSafari,
    isInAppBrowser,
    canPromptDirectly,
    modalOpen,
    setModalOpen,
    triggerInstall,
  } = usePWAInstall();

  const NAV = [
    {
      section: '市場行情',
      items: [
        {
          to: '/',
          label: '大盤',
          icon: LayoutDashboard,
          badge: `${watchlist.length}`,
        },
        {
          to: `/stock/${selectedSymbol || 'AAPL'}`,
          label: '個股',
          icon: TrendingUp,
          badge: selectedSymbol,
        },
      ],
    },
    {
      section: '個人資產',
      items: [
        {
          to: '/overview',
          label: '資產總覽',
          icon: PieChart,
        },
        {
          to: '/portfolio',
          label: '持股明細',
          icon: Briefcase,
          badge: holdings.length > 0 ? `${holdings.length}` : undefined,
        },
        {
          to: '/dividends',
          label: '股利',
          icon: Coins,
        },
        {
          to: '/analytics',
          label: '績效與風險',
          icon: Activity,
        },
        {
          to: '/fire',
          label: '財務自由試算',
          icon: Flame,
        },
        {
          to: '/rebalance',
          label: '再平衡',
          icon: Scale,
        },
        {
          to: '/tax',
          label: '稅務試算',
          icon: Receipt,
        },
        {
          to: '/transactions',
          label: '交易紀錄',
          icon: ArrowLeftRight,
          badge: transactions.length > 0 ? `${transactions.length}` : undefined,
        },
        {
          to: '/assets',
          label: '淨值',
          icon: Layers,
        },
      ],
    },
    {
      section: '設定',
      items: [
        ...(CLOUD_ENABLED ? [{ to: '/settings/line', label: '通知', icon: Bell }] : []),
        {
          to: '/settings/data',
          label: '設定與備份',
          icon: Database,
        },
      ],
    },
  ];

  return (
    <>
      {/* Mobile backdrop */}
      <div
        onClick={onClose}
        className={cn(
          'fixed inset-0 z-[35] bg-slate-950/50 transition-opacity md:hidden',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
        aria-hidden
      />

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col bg-canvas transition-transform md:w-56',
          'h-[100dvh] max-h-[100dvh] pt-safe md:sticky md:top-0 md:self-start md:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
        )}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-3 px-5">
          <div className="flex items-center gap-2.5">
            <LogoMark className="h-8 w-8 shrink-0" />
            <div className="leading-tight">
              <p className="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-50">
                Stocktify
              </p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="btn-icon -mr-2 md:hidden"
              aria-label="關閉選單"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <nav className="no-scrollbar min-h-0 flex-1 space-y-5 md:space-y-4 overflow-y-auto overscroll-contain px-3 py-2">
          {NAV.map((group) => (
            <div key={group.section}>
              <p className="mb-1 px-3 text-[11px] font-medium text-slate-500 dark:text-zinc-500">
                {group.section}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      onClick={onClose}
                      className={({ isActive }) =>
                        cn(
                          'group relative flex items-center justify-between rounded-xl px-3 py-2 md:py-1.5 text-[13px] transition-colors',
                          isActive
                            ? 'bg-white font-semibold text-slate-900 before:absolute before:left-0 before:top-1/2 before:h-4 before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-accent dark:bg-zinc-800 dark:text-zinc-50'
                            : 'font-medium text-slate-600 hover:bg-slate-900/[0.05] hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100',
                        )
                      }
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-4 w-4 shrink-0 opacity-70 group-hover:opacity-100 group-aria-[current=page]:text-brand group-aria-[current=page]:opacity-100" />
                        <span className="truncate">{item.label}</span>
                      </div>
                      {item.badge && (
                        <span className="num max-w-[5.5rem] truncate text-[11px] font-medium text-slate-500 dark:text-zinc-500">
                          {item.badge}
                        </span>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* 底部：桌機只留狀態與安裝；幣別、外觀、登入在手機抽屜才出現，桌機由頂列負責 */}
        <div className="shrink-0 space-y-3 px-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] pt-3">
          <div className="space-y-2 rounded-2xl bg-white p-3 dark:bg-zinc-900 md:hidden">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-zinc-300">顯示幣別</span>
              <CurrencyToggle />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-zinc-300">外觀</span>
              <button type="button" onClick={toggleTheme} className="btn px-3 py-1.5">
                {theme === 'dark' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                <span>{theme === 'dark' ? '深色' : '淺色'}</span>
              </button>
            </div>
            {CLOUD_ENABLED && !user && (
              <div className="flex items-center gap-2 pt-1">
                <Link to="/login" onClick={onClose} className="btn flex-1">
                  登入
                </Link>
                <Link to="/register" onClick={onClose} className="btn btn-primary flex-1">
                  註冊
                </Link>
              </div>
            )}
          </div>

          {!isInstalled && (
            <button
              type="button"
              onClick={triggerInstall}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-900/[0.05] hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100"
            >
              <Smartphone className="h-4 w-4 opacity-70" />
              <span>安裝到桌面</span>
            </button>
          )}

          {user ? (
            <div className="flex items-center justify-between gap-2 px-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">{user.name}</p>
                <p className="truncate text-[11px] text-slate-500 dark:text-zinc-400">{user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  logout();
                  if (onClose) onClose();
                }}
                className="btn-icon -mr-2"
                title="登出帳號"
                aria-label="登出帳號"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <p className="hidden items-start gap-2 px-3 text-[11px] md:flex leading-relaxed text-slate-500 dark:text-zinc-500">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>帳本只存在這台裝置的瀏覽器，不註冊也能使用。</span>
            </p>
          )}
          <p className="num px-3 text-[11px] text-slate-500 dark:text-zinc-500">v{APP_VERSION}</p>
        </div>
      </aside>

      <InstallPromptModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        isIOS={isIOS}
        isSafari={isSafari}
        isInAppBrowser={isInAppBrowser}
        canPromptDirectly={canPromptDirectly}
        onDirectPrompt={triggerInstall}
      />
    </>
  );
}
