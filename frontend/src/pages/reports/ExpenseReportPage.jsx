import { useState } from 'react'
import ReportPrintDocument from '../../components/reports/ReportPrintDocument'
import {
  ReportDateFilterControls,
  ReportEqualTable,
  ReportMetricGrid,
  ReportPageShell,
} from '../../components/reports/ReportShell'
import { APP_UI } from '../../components/ui/layoutTokens'
import { useReportData, useReportPrint } from '../../hooks/useReportData'
import { formatLoanDate, INR_FORMATTER } from '../../utils/loanFormat'
import { buildReportPrintProps } from '../../utils/reportPrintConfig'

export default function ExpenseReportPage() {
  const [preset, setPreset] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [category, setCategory] = useState('all')
  const [paymentMethodId, setPaymentMethodId] = useState('all')
  const [page, setPage] = useState(1)

  const reportParams = {
    preset,
    dateFrom: preset === 'custom' ? dateFrom : '',
    dateTo: preset === 'custom' ? dateTo : '',
    category,
    paymentMethodId,
    page,
    limit: 20,
  }

  const {
    data,
    isLoading,
    errorMessage,
    exportingFormat,
    exportError,
    retry,
    handleExport,
  } = useReportData('expenses', reportParams)

  const { printData, isPreparingPrint, handlePrint } = useReportPrint({
    reportKey: 'expenses',
    params: reportParams,
    data,
  })

  const summary = data?.summary || {}
  const categoryBreakdown = data?.categoryBreakdown || []
  const categories = data?.metadata?.categories || []
  const paymentMethods = data?.metadata?.paymentMethods || []
  const canExport = Boolean(data?.permissions?.canExport)

  const metrics = [
    {
      label: 'Total Expenses',
      value: INR_FORMATTER.format(summary.totalExpenses || 0),
    },
    {
      label: 'Filtered Entries',
      value: String(summary.entriesCount ?? 0),
    },
    {
      label: 'Categories',
      value: String(summary.categoryCount ?? 0),
    },
  ]

  const categoryColumns = [
    {
      key: 'category',
      label: 'Expense Category',
      cellClassName: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
    },
    {
      key: 'count',
      label: 'Entries',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#4B5563]',
    },
    {
      key: 'amount',
      label: 'Total Amount',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.amount || 0),
    },
  ]

  const columns = [
    {
      key: 'date',
      label: 'Date',
      render: (row) => formatLoanDate(row.date),
    },
    {
      key: 'category',
      label: 'Expense Category',
      cellClassName: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
    },
    {
      key: 'amount',
      label: 'Amount',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.amount || 0),
    },
    { key: 'paymentMethod', label: 'Payment Method' },
    { key: 'paidFrom', label: 'Paid From' },
  ]

  const printProps = buildReportPrintProps('expenses', printData, {
    category,
    paymentMethodId,
  })

  return (
    <ReportPageShell
      title="Expense Reports"
      dateRange={data?.dateRange}
      canExport={canExport}
      exportingFormat={exportingFormat}
      onExport={handleExport}
      onPrint={handlePrint}
      isPreparingPrint={isPreparingPrint}
      printContent={<ReportPrintDocument {...printProps} />}
      errorMessage={errorMessage}
      exportError={exportError}
      filterBar={
        <ReportDateFilterControls
          preset={preset}
          dateFrom={dateFrom}
          dateTo={dateTo}
          onPresetChange={(v) => {
            setPreset(v)
            setPage(1)
          }}
          onDateFromChange={(v) => {
            setDateFrom(v)
            setPage(1)
          }}
          onDateToChange={(v) => {
            setDateTo(v)
            setPage(1)
          }}
          hasExtraReset={category !== 'all' || paymentMethodId !== 'all'}
          onReset={() => {
            setPreset('all')
            setDateFrom('')
            setDateTo('')
            setCategory('all')
            setPaymentMethodId('all')
            setPage(1)
          }}
        >
          <select
            aria-label="Filter by expense category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value)
              setPage(1)
            }}
            className={APP_UI.filterSelectAuto}
          >
            <option value="all">All Expense Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by payment method"
            value={paymentMethodId}
            onChange={(e) => {
              setPaymentMethodId(e.target.value)
              setPage(1)
            }}
            className={APP_UI.filterSelectAuto}
          >
            <option value="all">All Payment Methods</option>
            {paymentMethods.map((pm) => (
              <option key={pm.id} value={pm.id}>
                {pm.name}
              </option>
            ))}
          </select>
        </ReportDateFilterControls>
      }
    >
      <ReportMetricGrid metrics={metrics} isLoading={isLoading} />

      <ReportEqualTable
        title="Category-wise Expenses"
        columns={categoryColumns}
        rows={categoryBreakdown}
        isLoading={isLoading}
        errorMessage={errorMessage}
        emptyMessage="No category expenses recorded for the selected period."
        onRetry={retry}
        minWidthClass="min-w-[540px]"
      />

      <ReportEqualTable
        title="Expense Records"
        columns={columns}
        rows={data?.items || []}
        isLoading={isLoading}
        errorMessage={errorMessage}
        emptyMessage="No expense entries match the selected filters."
        onRetry={retry}
        pagination={data?.pagination}
        onPageChange={setPage}
        minWidthClass="min-w-[780px]"
      />
    </ReportPageShell>
  )
}
