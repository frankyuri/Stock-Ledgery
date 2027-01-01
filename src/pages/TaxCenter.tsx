import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/ui/EmptyState';
import { Meter } from '@/components/ui/Meter';
import { MetricStrip } from '@/components/ui/MetricStrip';
import { PageHeader } from '@/components/ui/PageHeader';
import { cn } from '@/lib/cn';
import { formatCurrency, formatShares, formatTotal } from '@/lib/format';
import { convert } from '@/lib/fx';
import { useCurrency } from '@/lib/hooks/useCurrency';
import { useDividendOverview } from '@/lib/hooks/useDividendOverview';
import {
  analyzeOverseasIncomeAMT,
  analyzeSecondGenNHI,
  analyzeTaiwanDividendTaxStrategy,
  analyzeUSWithholdingTax,
  isTaiwanStock,
  overseasIncomeOfYear,
  TAIWAN_TAX_BRACKETS,
  type SecondGenNHIReport,
  type TaiwanDividendTaxStrategyReport,
} from '@/lib/taxAnalytics';
import { useStockStore } from '@/store/useStockStore';

const ntd = (v: number) => formatTotal(v, 'TWD');

export function TaxCenter() {
  const transactions = useStockStore((s) => s.transactions);
  const { fxRate, fxRates } = useCurrency();
  const [selectedMarginalRate, setSelectedMarginalRate] = useState(0.12);

  // 稅務一律以台幣計算
  const { overview: dividendOverview } = useDividendOverview('TWD');

  // 1. 二代健保試算
  const nhiReport = useMemo(() => {
    if (!dividendOverview) return null;
    return analyzeSecondGenNHI(dividendOverview.items);
  }, [dividendOverview]);

  // 2. 綜所稅 8.5% 抵減 vs 28% 分開計稅
  const twTaxReport = useMemo(() => {
    const twDiv = nhiReport ? nhiReport.totalTaiwanAnnualDividend : 0;
    return analyzeTaiwanDividendTaxStrategy(twDiv, selectedMarginalRate);
  }, [nhiReport, selectedMarginalRate]);

  // 3. 美股 30% 預扣稅與 UCITS
  const usTaxReport = useMemo(() => {
    if (!dividendOverview) return null;
    // 30% 預扣只適用美國來源股利，港股、日股等不在此列
    const totalUSD = dividendOverview.items
      .filter((h) => h.currency === 'USD')
      .reduce((acc, h) => acc + h.estimatedAnnualIncome, 0);
    return analyzeUSWithholdingTax(totalUSD, fxRate);
  }, [dividendOverview, fxRate]);

  // 4. 海外所得最低稅負制 (AMT)
  const taxYear = new Date().getFullYear();
  const amtReport = useMemo(() => {
    const { gain, dividends } = overseasIncomeOfYear(transactions, taxYear, fxRates);
    // 年度還沒過完，帳本裡的股利少於全年預估時，用預估值
    const estimated = (dividendOverview?.items ?? [])
      .filter((h) => !isTaiwanStock(h.symbol))
      .reduce(
        (sum, h) => sum + (convert(h.estimatedAnnualIncome, h.currency, 'TWD', fxRates) ?? 0),
        0,
      );
    return analyzeOverseasIncomeAMT(gain, Math.max(dividends, estimated));
  }, [transactions, taxYear, fxRates, dividendOverview]);


  const bestTwTax =
    twTaxReport.recommendedStrategy === 'CONSOLIDATED'
      ? twTaxReport.consolidated.netTax
      : twTaxReport.separated.netTax;

  const header = (
    <PageHeader
      title="稅務試算"
      hint="用你的持股估算股利相關的稅費。結果只供參考，實際申報以國稅局與健保署的規定為準。"
    />
  );

  if (transactions.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          title="有交易紀錄之後才能試算"
          actions={
            <Link to="/transactions" className="btn btn-primary">
              新增交易
            </Link>
          }
        >
          記下交易後，這裡會估算健保補充保費、股利報稅方式、美股預扣稅與海外所得。
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      {header}

      <MetricStrip
        items={[
          {
            label: '健保補充保費',
            value: ntd(nhiReport?.totalAnnualTax ?? 0),
            hint:
              nhiReport && nhiReport.triggeredCount > 0
                ? `${nhiReport.triggeredCount} 檔單次股利達 2 萬元`
                : '沒有單次達 2 萬元的股利',
          },
          {
            label: '台股股利稅',
            value:
              bestTwTax < 0 ? `可抵 ${ntd(-bestTwTax)}` : ntd(bestTwTax),
            tone: bestTwTax < 0 ? 'text-up' : undefined,
            hint:
              twTaxReport.recommendedStrategy === 'CONSOLIDATED'
                ? '合併計稅較划算'
                : '分開計稅較划算',
          },
          {
            label: '美股預扣稅',
            value: ntd(usTaxReport?.usTaxWithheldTWD ?? 0),
            hint: `${formatCurrency(usTaxReport?.usTaxWithheldUSD ?? 0, 'USD')}，股利的 30%`,
          },
          {
            label: `${taxYear} 年海外所得`,
            value: ntd(amtReport.totalOverseasIncomeTWD),
            hint: amtReport.declarationRequired ? '已達 100 萬，需要申報' : '未達 100 萬，不用申報',
          },
        ]}
      />

      <NhiSection report={nhiReport} />

      <section className="card overflow-hidden">
        <div className="card-header">
          <div>
            <h2 className="section-title">台股股利怎麼報稅</h2>
            <p className="section-hint">{twTaxReport.recommendationExplanation}</p>
          </div>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-500 dark:text-zinc-400">你的稅率</span>
            <select
              value={selectedMarginalRate}
              onChange={(e) => setSelectedMarginalRate(Number(e.target.value))}
              className="input w-auto py-2 text-sm"
            >
              {TAIWAN_TAX_BRACKETS.map((b) => (
                <option key={b.rate} value={b.rate}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <TaxComparison report={twTaxReport} />
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="section-title">美股股利預扣稅</h2>
              <p className="section-hint">非美籍投資人領美國股利，會先被扣 30%</p>
            </div>
          </div>
          <div className="card-body">
            <Rows
              rows={[
                ['預估全年股利', formatCurrency(usTaxReport?.grossDividendUSD ?? 0, 'USD')],
                ['預扣 30%', formatCurrency(-(usTaxReport?.usTaxWithheldUSD ?? 0), 'USD')],
                [
                  '實際入帳',
                  formatCurrency(usTaxReport?.netDividendReceivedUSD ?? 0, 'USD'),
                  true,
                ],
              ]}
            />
            <p className="mt-5 text-sm leading-relaxed text-slate-600 dark:text-zinc-300">
              如果同樣的部位改用愛爾蘭註冊的 UCITS ETF，美國股利只扣 15%，每年少扣約{' '}
              <strong className="num">{ntd(usTaxReport?.ucitsAnnualSavingsTWD ?? 0)}</strong>
              。以年報酬 7% 再投入估算，10 年約多{' '}
              <strong className="num">{ntd(usTaxReport?.tenYearCompoundSavingsTWD ?? 0)}</strong>
              ，20 年約多{' '}
              <strong className="num">
                {ntd(usTaxReport?.twentyYearCompoundSavingsTWD ?? 0)}
              </strong>
              。
            </p>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="section-title">{taxYear} 年海外所得</h2>
              <p className="section-hint">
                滿 100 萬要申報，基本所得額超過 750 萬的部分課 20%
              </p>
            </div>
          </div>
          <div className="card-body">
            <div className="mb-2 flex items-baseline justify-between gap-3 text-sm">
              <span className="text-slate-500 dark:text-zinc-400">占 750 萬的比例</span>
              <span className="num font-num font-semibold text-slate-900 dark:text-zinc-100">
                {amtReport.safetyPercentage}%
              </span>
            </div>
            <Meter
              percent={amtReport.safetyPercentage}
              label="海外所得占 750 萬免稅額的比例"
              tone={amtReport.safetyPercentage >= 80 ? 'bg-down' : 'bg-brand'}
            />
            <div className="mt-5">
              <Rows
                rows={[
                  ['今年已實現損益', ntd(amtReport.realizedOverseasGainTWD)],
                  ['全年海外股利', ntd(amtReport.usAnnualDividendTWD)],
                  ['合計', ntd(amtReport.totalOverseasIncomeTWD), true],
                  ...(amtReport.amtTaxDue > 0
                    ? ([['預估要繳', ntd(amtReport.amtTaxDue), true]] as Row[])
                    : []),
                ]}
              />
            </div>
            <p className="mt-4 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              只算 {taxYear} 年的賣出與股利，以成交日匯率換算；帳本裡的股利少於全年預估時，用預估值。750 萬要把整戶的基本所得一起算，這裡只包含你記在帳本裡的部分。
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

type Row = [label: string, value: string, strong?: boolean];

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="divide-y divide-slate-100 text-sm dark:divide-zinc-800">
      {rows.map(([label, value, strong]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className={cn(strong ? 'font-semibold' : 'text-slate-500 dark:text-zinc-400')}>
            {label}
          </dt>
          <dd
            className={cn(
              'num font-num text-slate-900 dark:text-zinc-100',
              strong && 'text-base font-bold',
            )}
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function TaxComparison({ report }: { report: TaiwanDividendTaxStrategyReport }) {
  const { consolidated, separated, annualDividend, marginalRate, recommendedStrategy } = report;
  return (
    <div className="grid grid-cols-1 gap-px bg-slate-200/70 dark:bg-zinc-800 md:grid-cols-2">
      <Option
        title="合併計稅"
        hint="股利併入所得，另外可抵 8.5%（全戶上限 8 萬）"
        best={recommendedStrategy === 'CONSOLIDATED'}
      >
        <Rows
          rows={[
            ['預估全年股利', ntd(annualDividend)],
            [`稅率 ${(marginalRate * 100).toFixed(0)}%`, ntd(consolidated.grossTax)],
            ['股利抵減', ntd(-consolidated.taxCredit)],
            consolidated.netTax < 0
              ? ['可抵其他稅或退稅', ntd(-consolidated.netTax), true]
              : ['要繳', ntd(consolidated.netTax), true],
          ]}
        />
      </Option>
      <Option
        title="分開計稅"
        hint="股利不併入所得，單獨課 28%，沒有抵減"
        best={recommendedStrategy === 'SEPARATED'}
      >
        <Rows
          rows={[
            ['預估全年股利', ntd(annualDividend)],
            ['稅率 28%', ntd(separated.grossTax)],
            ['要繳', ntd(separated.netTax), true],
          ]}
        />
      </Option>
    </div>
  );
}

function Option({
  title,
  hint,
  best,
  children,
}: {
  title: string;
  hint: string;
  best: boolean;
  children: ReactNode;
}) {
  return (
    <div className="bg-white p-4 dark:bg-zinc-900 sm:p-6">
      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-zinc-100">
        {title}
        {best && (
          <span className="rounded-md bg-brand px-2 py-0.5 text-xs font-semibold text-white">
            較划算
          </span>
        )}
      </h3>
      <p className="mb-2 mt-0.5 text-xs text-slate-500 dark:text-zinc-400">{hint}</p>
      {children}
    </div>
  );
}

function NhiSection({ report }: { report: SecondGenNHIReport | null }) {
  const items = report?.items ?? [];
  return (
    <section className="card overflow-hidden">
      <div className="card-header pb-3">
        <div>
          <h2 className="section-title">二代健保補充保費</h2>
          <p className="section-hint">
            單次股利滿 NT$ 20,000 會先扣 2.11%。政府曾規劃改成全年合併計算，這裡仍用單次規定試算。
          </p>
        </div>
      </div>
      {items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>標的</th>
                <th className="text-right">股數</th>
                <th>頻率</th>
                <th className="text-right">預估單次</th>
                <th>狀態</th>
                <th className="text-right">單次扣費</th>
                <th className="text-right">全年扣費</th>
                <th className="text-right">不扣費的股數上限</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.symbol}>
                  <td>
                    <span className="font-bold text-slate-900 dark:text-zinc-100">
                      {item.symbol}
                    </span>
                    <span className="block max-w-[10rem] truncate text-xs text-slate-500 dark:text-zinc-400">
                      {item.name}
                    </span>
                  </td>
                  <td className="num text-right">{formatShares(item.shares)}</td>
                  <td>{item.frequency}</td>
                  <td className="num text-right font-semibold text-slate-900 dark:text-zinc-100">
                    {ntd(item.dividendPerPayout)}
                  </td>
                  <td
                    className={cn(
                      'font-semibold',
                      item.isTriggered
                        ? 'text-down'
                        : item.isNearLimit
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'font-normal',
                    )}
                  >
                    {item.isTriggered ? '會扣' : item.isNearLimit ? '接近 2 萬' : '不會扣'}
                  </td>
                  <td className="num text-right">{ntd(item.nhiTaxPerPayout)}</td>
                  <td className="num text-right">{ntd(item.annualTotalNhiTax)}</td>
                  <td className="num text-right">
                    {item.isTriggered ? `${formatShares(item.maxSharesUnderLimit)} 股` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="px-4 pb-8 pt-4 text-sm text-slate-500 dark:text-zinc-400 sm:px-6">
          目前沒有會配息的台股。
        </p>
      )}
    </section>
  );
}
