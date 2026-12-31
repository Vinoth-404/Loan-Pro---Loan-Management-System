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

const INCOME_CATEGORY_OPTIONS = [
  { value: 'all', label: 'All Income Categories' },
  { value: 'interest', label: 'Interest Income' },
  { value: 'processing_fee', label: 'Processing Fee Income' },
  { value: 'other', label: 'Other Income' },
]

export default function IncomeReportPage() {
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
  } = useReportData('income', reportParams)

  const { printData, isPreparingPrint, handlePrint } = useReportPrint({
    reportKey: 'income',
    params: reportParams,
    data,
  })

  const summary = data?.summary || {}
  const paymentMethods = data?.metadata?.paymentMethods || []
  const canExport = Boolean(data?.permissions?.canExport)

  const metrics = [
    {
      label: 'Interest Income',
      value: INR_FORMATTER.format(summary.interestIncome || 0),
    },
    {
      label: 'Processing Fee Income',
      value: INR_FORMATTER.format(summary.processingFeeIncome || 0),
    },
    {
      label: 'Other Income',
      value: INR_FORMATTER.format(summary.otherIncome || 0),
    },
    {
      label: 'Total Income',
      value: INR_FORMATTER.format(summary.totalIncome || 0),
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
      label: 'Income Category',
      cellClassName: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
    },
    {
      key: 'amount',
      label: 'Amount',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.amount || 0),
    },
    { key: 'paymentMethod', label: 'Payment Method' },
    { key: 'receivedInto', label: 'Received Into' },
  ]

  const printProps = buildReportPrintProps('income', printData, {
    category,
    paymentMethodId,
  })

  return (
    <ReportPageShell
      title="Income Reports"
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
            aria-label="Filter by income category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value)
              setPage(1)
            }}
            className={APP_UI.filterSelectAuto}
          >
            {INCOME_CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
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
        columns={columns}
        rows={data?.items || []}
        isLoading={isLoading}
        errorMessage={errorMessage}
        emptyMessage="No income records found for the selected filters."
        onRetry={retry}
        pagination={data?.pagination}
        onPageChange={setPage}
        minWidthClass="min-w-[780px]"
      />
    </ReportPageShell>
  )
}
