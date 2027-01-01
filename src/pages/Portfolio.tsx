import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { LedgerHints } from '@/components/portfolio/LedgerHints';
import { PortfolioTable } from '@/components/tables/PortfolioTable';
import { QuickTradeModal } from '@/components/modals/QuickTradeModal';
import { CurrencyToggle } from '@/components/ui/CurrencyToggle';
import { EmptyState } from '@/components/ui/EmptyState';
import { MetricStrip } from '@/components/ui/MetricStrip';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { ValuationNotice } from '@/components/ui/ValuationNotice';
import { changeColor, formatPercent, formatTotal } from '@/lib/format';
import { usePortfolioValuation } from '@/lib/hooks/usePortfolioValuation';

export function Portfolio() {
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const { valuation, failedSymbols, isLoading, isError, error, hasHoldings } =
    usePortfolioValuation();
  const { base } = valuation;

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader title="持股明細" hint="均價由交易紀錄自動計算，含手續費。">
        <CurrencyToggle className="md:hidden" />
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
          記下買進紀錄後，這裡會列出每檔的股數、均價、市值與損益。
        </EmptyState>
      ) : (
        <>
          {isError && (
            <p className="rounded-xl bg-rose-100/70 px-4 py-2.5 text-sm text-rose-900 dark:bg-rose-400/10 dark:text-rose-200">
              讀不到最新報價：{(error as Error)?.message ?? '網路連線異常'}
            </p>
          )}
          <LedgerHints />
          {isLoading ? (
            <Skeleton className="h-96 w-full rounded-2xl" />
          ) : (
            <>
              <ValuationNotice
                failedSymbols={failedSymbols}
                missingCurrencies={valuation.missingCurrencies}
              />
              <MetricStrip
                items={[
                  {
                    label: '總市值',
                    value: formatTotal(valuation.totalValue, base),
                    hint: `成本 ${formatTotal(valuation.totalCost, base)}`,
                  },
                  {
                    label: '未實現損益',
                    value: formatTotal(valuation.totalGain, base, true),
                    tone: changeColor(valuation.totalGain),
                    hint: formatPercent(valuation.totalGainPercent),
                  },
                  {
                    label: '今日變動',
                    value: formatTotal(valuation.dayChange, base, true),
                    tone: changeColor(valuation.dayChange),
                    hint: formatPercent(valuation.dayChangePercent),
                  },
                  {
                    label: '匯差損益',
                    value: valuation.hasFxGain ? formatTotal(valuation.fxGain, base, true) : '—',
                    tone: valuation.hasFxGain ? changeColor(valuation.fxGain) : undefined,
                    hint: valuation.hasFxGain
                      ? '不含在未實現損益內'
                      : '外幣交易記下匯率後會計算',
                  },
                ]}
              />
              <PortfolioTable data={valuation.holdings} base={base} />
            </>
          )}
        </>
      )}

      <QuickTradeModal isOpen={tradeModalOpen} onClose={() => setTradeModalOpen(false)} />
    </div>
  );
}
