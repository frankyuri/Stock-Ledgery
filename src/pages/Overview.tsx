import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Plus } from 'lucide-react';
import { AllocationPie, type PieSlice } from '@/components/charts/AllocationPie';
import { MonthlyReportModal } from '@/components/modals/MonthlyReportModal';
import { QuickTradeModal } from '@/components/modals/QuickTradeModal';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { PortfolioHero } from '@/components/ui/PortfolioHero';
import { Skeleton } from '@/components/ui/Skeleton';
import { ValuationNotice } from '@/components/ui/ValuationNotice';
import { cn } from '@/lib/cn';
import {
  changeColor,
  formatCurrency,
  formatNumber,
  formatPercent,
  formatShares,
  formatSigned,
  formatTotal,
} from '@/lib/format';
import { useCurrency } from '@/lib/hooks/useCurrency';
import { usePortfolioValuation } from '@/lib/hooks/usePortfolioValuation';
import { ledgerTotals } from '@/lib/ledgerTotals';
import type { PortfolioValuation, ValuedHolding } from '@/lib/portfolioValue';
import { useStockStore } from '@/store/useStockStore';

export function Overview() {
  const transactions = useStockStore((s) => s.transactions);
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const { baseCurrency, fxRates } = useCurrency();
  const { valuation, failedSymbols, isLoading, hasHoldings } = usePortfolioValuation();

  const totals = useMemo(
    () => ledgerTotals(transactions, baseCurrency, fxRates),
    [transactions, baseCurrency, fxRates],
  );

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader title="資產總覽" hint={`所有市場的持股都換算成${baseCurrency === 'TWD' ? '台幣' : '美元'}計算。`}>
        <CurrencyToggle className="md:hidden" />
        {hasHoldings && (
          <button type="button" onClick={() => setReportModalOpen(true)} className="btn">
            <FileText className="h-4 w-4" />
            月報
          </button>
        )}
        <button type="button" onClick={() => setTradeModalOpen(true)} className="btn btn-primary">
          <Plus className="h-4 w-4" />
          記一筆
        </button>
      </PageHeader>

      {!hasHoldings ? (
        <EmptyState
          title="還沒有持股"
          actions={
            <>
              <button
                type="button"
                onClick={() => setTradeModalOpen(true)}
                className="btn btn-primary"
              >
                記下第一筆買進
              </button>
              <Link to="/transactions" className="btn">
                匯入券商對帳單
              </Link>
            </>
          }
        >
          記下買進紀錄後，這裡會顯示總市值、配置比例與每檔的損益。
        </EmptyState>
      ) : isLoading ? (
        <Skeleton className="h-80 w-full rounded-2xl" />
      ) : (
        <>
          <ValuationNotice
            failedSymbols={failedSymbols}
            missingCurrencies={valuation.missingCurrencies}
          />
          <PortfolioHero
            valuation={valuation}
            stats={[
              {
                label: '未實現損益',
                value: valuation.totalGain,
                percent: valuation.totalGainPercent,
              },
              { label: '已實現損益', value: totals.realized, hint: '賣出，已扣費稅' },
              { label: '已領股利', value: totals.dividends, hint: '帳本紀錄，稅後' },
            ]}
          />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <AllocationCard valuation={valuation} />
            <RankingCard valuation={valuation} />
          </div>

          <CurrencyBreakdown valuation={valuation} />
          <DetailTable valuation={valuation} />
        </>
      )}

      <QuickTradeModal isOpen={tradeModalOpen} onClose={() => setTradeModalOpen(false)} />
      <MonthlyReportModal
        isOpen={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        valuation={valuation}
        transactions={transactions}
      />
    </div>
  );
}

function AllocationCard({ valuation }: { valuation: PortfolioValuation }) {
  const slices: PieSlice[] = valuation.holdings.map((h) => ({
    key: h.symbol,
    label: h.symbol,
    value: h.valueBase,
  }));
  const top3 = valuation.holdings.slice(0, 3).reduce((s, h) => s + h.weight, 0);
  return (
    <section className="card min-w-0">
      <div className="card-header">
        <div>
          <h2 className="section-title">資產配置</h2>
          <p className="section-hint">
            前三大持股合計 {top3.toFixed(1)}%
            {top3 > 70 && valuation.holdings.length > 3 && '，集中度偏高'}
          </p>
        </div>
      </div>
      <div className="card-body">
        <AllocationPie data={slices} currency={valuation.base} />
      </div>
    </section>
  );
}

function RankingCard({ valuation }: { valuation: PortfolioValuation }) {
  const ranked = [...valuation.holdings].sort((a, b) => b.gainBase - a.gainBase);
  const max = Math.max(...ranked.map((h) => Math.abs(h.gainBase)), 1);
  const gainers = ranked.filter((h) => h.gainBase > 0).length;
  const losers = ranked.filter((h) => h.gainBase < 0).length;
  const shown = ranked.length > 7 ? [...ranked.slice(0, 4), ...ranked.slice(-3)] : ranked;
  return (
    <section className="card min-w-0">
      <div className="card-header">
        <div>
          <h2 className="section-title">損益貢獻</h2>
          <p className="section-hint">
            {gainers} 檔獲利、{losers} 檔虧損
            {ranked.length > 7 && '，只列出前 4 名與後 3 名'}
          </p>
        </div>
      </div>
      <ul className="card-body space-y-3.5">
        {shown.map((h) => (
          <li key={h.symbol}>
            <Link to={`/stock/${encodeURIComponent(h.symbol)}`} className="group block">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm">
                  <span className="font-bold text-slate-900 group-hover:text-brand dark:text-zinc-100">
                    {h.symbol}
                  </span>
                  <span className="ml-2 text-xs text-slate-500 dark:text-zinc-400">{h.name}</span>
                </span>
                <span
                  className={cn(
                    'num shrink-0 font-num text-sm font-semibold',
                    changeColor(h.gainBase),
                  )}
                >
                  {formatTotal(h.gainBase, valuation.base, true)}
                  <span className="ml-1.5 text-xs font-medium">
                    {formatPercent(h.gainLossPercent)}
                  </span>
                </span>
              </div>
              <div className="mt-1.5 h-2.5 bg-slate-100 dark:bg-zinc-800">
                <div
                  className={cn('ticks h-full', h.gainBase >= 0 ? 'bg-up' : 'bg-down')}
                  style={{ width: `${Math.max(1, (Math.abs(h.gainBase) / max) * 100)}%` }}
                />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface CurrencyGroup {
  currency: string;
  count: number;
  value: number;
  gain: number;
  valueBase: number;
}

function CurrencyBreakdown({ valuation }: { valuation: PortfolioValuation }) {
  const groups = useMemo(() => {
    const map = new Map<string, CurrencyGroup>();
    for (const h of valuation.holdings) {
      const g = map.get(h.currency) ?? {
        currency: h.currency,
        count: 0,
        value: 0,
        gain: 0,
        valueBase: 0,
      };
      g.count += 1;
      g.value += h.marketValue;
      g.gain += h.gainLoss;
      g.valueBase += h.valueBase;
      map.set(h.currency, g);
    }
    return [...map.values()].sort((a, b) => b.valueBase - a.valueBase);
  }, [valuation.holdings]);

  if (groups.length < 2) return null;
  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="section-title">各幣別部位</h2>
          <p className="section-hint">
            以原幣顯示
            {valuation.hasFxGain &&
              `，匯率變動另外影響 ${formatTotal(valuation.fxGain, valuation.base, true)}（未含在未實現損益內）`}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-4 p-4 sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
        {groups.map((g) => (
          <div key={g.currency} className="min-w-0">
            <dt className="flex items-baseline justify-between gap-2 text-xs text-slate-500 dark:text-zinc-400">
              <span className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                {g.currency}
              </span>
              <span>
                {g.count} 檔 ·{' '}
                {((g.valueBase / Math.max(valuation.totalValue, 1)) * 100).toFixed(1)}%
              </span>
            </dt>
            <dd className="num mt-1 font-num text-lg font-bold text-slate-900 dark:text-zinc-100">
              {formatTotal(g.value, g.currency)}
            </dd>
            <dd className={cn('num font-num text-xs font-semibold', changeColor(g.gain))}>
              {formatTotal(g.gain, g.currency, true)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function DetailTable({ valuation }: { valuation: PortfolioValuation }) {
  return (
    <section className="card overflow-hidden">
      <div className="card-header pb-3">
        <div>
          <h2 className="section-title">持股明細</h2>
          <p className="section-hint">單價為原幣，市值與損益已換算成 {valuation.base}</p>
        </div>
        <Link to="/portfolio" className="btn">
          管理持股
        </Link>
      </div>
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>標的</th>
              <th className="text-right">股數</th>
              <th className="text-right">均價</th>
              <th className="text-right">現價</th>
              <th className="text-right">今日</th>
              <th className="text-right">市值</th>
              <th className="text-right">未實現損益</th>
            </tr>
          </thead>
          <tbody>
            {valuation.holdings.map((h) => (
              <DetailRow key={h.symbol} h={h} base={valuation.base} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DetailRow({ h, base }: { h: ValuedHolding; base: string }) {
  return (
    <tr>
      <td>
        <Link to={`/stock/${encodeURIComponent(h.symbol)}`} className="group block">
          <span className="font-bold text-slate-900 group-hover:text-brand dark:text-zinc-100">
            {h.symbol}
          </span>
          <span className="block max-w-[10rem] truncate text-xs text-slate-500 dark:text-zinc-400">
            {h.name}
          </span>
        </Link>
      </td>
      <td className="num text-right">{formatShares(h.shares)}</td>
      <td className="num text-right">{formatCurrency(h.avgCost, h.currency)}</td>
      <td className="num text-right">{formatCurrency(h.price, h.currency)}</td>
      <td className={cn('num text-right', changeColor(h.change))}>
        {formatSigned(h.change)}
        <span className="block text-xs">{formatPercent(h.changePercent)}</span>
      </td>
      <td className="num text-right font-semibold text-slate-900 dark:text-zinc-100">
        {formatNumber(h.valueBase, base === 'TWD' ? 0 : 2)}
      </td>
      <td className={cn('num text-right font-semibold', changeColor(h.gainBase))}>
        {formatSigned(h.gainBase, base === 'TWD' ? 0 : 2)}
        <span className="block text-xs font-medium">{formatPercent(h.gainLossPercent)}</span>
      </td>
    </tr>
  );
}
