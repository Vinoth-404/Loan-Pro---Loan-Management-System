import { useState } from 'react'
import ReportPrintDocument from '../../components/reports/ReportPrintDocument'
import {
  ReportDateFilterControls,
  ReportEqualTable,
  ReportMetricGrid,
  ReportPageShell,
} from '../../components/reports/ReportShell'
import { APP_UI } from '../../components/ui/layoutTokens'
import { useAuth } from '../../hooks/useAuth'
import { useReportData, useReportPrint } from '../../hooks/useReportData'
import { formatLoanDate, INR_FORMATTER } from '../../utils/loanFormat'
import { buildReportPrintProps } from '../../utils/reportPrintConfig'

const COLLECTION_VIEWS = [
  { key: 'daily', label: 'Daily Collection', defaultPreset: 'today' },
  { key: 'weekly', label: 'Weekly Collection', defaultPreset: 'week' },
  { key: 'monthly', label: 'Monthly Collection', defaultPreset: 'month' },
]

export default function CollectionReportPage() {
  const { user } = useAuth()
  const isCollectorUser = user?.role === 'Collector'

  const [viewType, setViewType] = useState('daily')
  const [preset, setPreset] = useState('today')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [collectorId, setCollectorId] = useState('all')
  const [paymentMethodId, setPaymentMethodId] = useState('all')
  const [page, setPage] = useState(1)

  const reportParams = {
    viewType,
    preset,
    dateFrom: preset === 'custom' ? dateFrom : '',
    dateTo: preset === 'custom' ? dateTo : '',
    collectorId,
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
  } = useReportData('collections', reportParams)

  const { printData, isPreparingPrint, handlePrint } = useReportPrint({
    reportKey: 'collections',
    params: reportParams,
    data,
  })

  const summary = data?.summary || {}
  const collectors = data?.metadata?.collectors || []
  const paymentMethods = data?.metadata?.paymentMethods || []
  const canExport = Boolean(data?.permissions?.canExport)

  const metrics = [
    {
      label: 'Total Due',
      value: INR_FORMATTER.format(summary.totalDue || 0),
    },
    {
      label: 'Total Collected',
      value: INR_FORMATTER.format(summary.totalCollected || 0),
    },
    {
      label: 'Pending Amount',
      value: INR_FORMATTER.format(summary.pendingAmount || 0),
    },
    {
      label: 'Collection Count',
      value: String(summary.collectionCount ?? 0),
    },
  ]

  const columns = [
    {
      key: 'paymentDate',
      label: 'Payment Date',
      render: (row) => formatLoanDate(row.paymentDate),
    },
    {
      key: 'customerName',
      label: 'Customer Name',
      cellClassName: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
    },
    {
      key: 'loanCode',
      label: 'Loan ID',
      cellClassName: 'truncate px-4 py-3 text-center font-mono font-semibold text-[#111111]',
    },
    {
      key: 'installmentNumber',
      label: 'Installment Number',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
      render: (row) => `#${row.installmentNumber}`,
    },
    {
      key: 'amountCollected',
      label: 'Amount Collected',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.amountCollected || 0),
    },
    { key: 'paymentMethod', label: 'Payment Method' },
    { key: 'collectorName', label: 'Collector' },
  ]

  const activeViewLabel =
    COLLECTION_VIEWS.find((v) => v.key === viewType)?.label ||
    'Daily Collection'

  const printProps = buildReportPrintProps('collections', printData, {
    viewType,
    collectorId,
    paymentMethodId,
  })

  return (
    <ReportPageShell
      title={`Collection Reports — ${activeViewLabel}`}
      dateRange={data?.dateRange}
      canExport={canExport}
      exportingFormat={exportingFormat}
      onExport={handleExport}
      onPrint={handlePrint}
      isPreparingPrint={isPreparingPrint}
      printContent={<ReportPrintDocument {...printProps} />}
      errorMessage={errorMessage}
      exportError={exportError}
      topTabs={
        <div role="tablist" aria-label="Collection period views" className={APP_UI.tabList}>
          {COLLECTION_VIEWS.map((view) => {
            const active = viewType === view.key
            return (
              <button
                key={view.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setViewType(view.key)
                  setPreset(view.defaultPreset)
                  setDateFrom('')
                  setDateTo('')
                  setPage(1)
                }}
                className={
                  active ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive
                }
              >
                {view.label}
              </button>
            )
          })}
        </div>
      }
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
          hasExtraReset={
            collectorId !== 'all' || paymentMethodId !== 'all'
          }
          onReset={() => {
            const defPreset =
              COLLECTION_VIEWS.find((v) => v.key === viewType)
                ?.defaultPreset || 'today'
            setPreset(defPreset)
            setDateFrom('')
            setDateTo('')
            setCollectorId('all')
            setPaymentMethodId('all')
            setPage(1)
          }}
        >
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

          {!isCollectorUser ? (
            <select
              aria-label="Filter by collector"
              value={collectorId}
              onChange={(e) => {
                setCollectorId(e.target.value)
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Collectors</option>
              {collectors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName}
                </option>
              ))}
            </select>
          ) : null}
        </ReportDateFilterControls>
      }
    >
      <ReportMetricGrid metrics={metrics} isLoading={isLoading} />
      <ReportEqualTable
        columns={columns}
        rows={data?.items || []}
        isLoading={isLoading}
        errorMessage={errorMessage}
        emptyMessage="No collection records found for the selected period."
        onRetry={retry}
        pagination={data?.pagination}
        onPageChange={setPage}
        minWidthClass="min-w-[910px]"
      />
    </ReportPageShell>
  )
}
