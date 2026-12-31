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

export default function CollectorPerformanceReportPage() {
  const { user } = useAuth()
  const isCollectorUser = user?.role === 'Collector'

  const [preset, setPreset] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [collectorId, setCollectorId] = useState('all')
  const [page, setPage] = useState(1)

  const reportParams = {
    preset,
    dateFrom: preset === 'custom' ? dateFrom : '',
    dateTo: preset === 'custom' ? dateTo : '',
    collectorId,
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
  } = useReportData('collector-performance', reportParams)

  const { printData, isPreparingPrint, handlePrint } = useReportPrint({
    reportKey: 'collector-performance',
    params: reportParams,
    data,
  })

  const summary = data?.summary || {}
  const collectors = data?.metadata?.collectors || []
  const selectedCollectorId = data?.selectedCollectorId
  const detailRecords = data?.detailRecords || []
  const canExport = Boolean(data?.permissions?.canExport)

  const metrics = [
    {
      label: 'Assigned Customers',
      value: String(summary.assignedCustomers ?? 0),
    },
    {
      label: 'Assigned Active Loans',
      value: String(summary.assignedActiveLoans ?? 0),
    },
    {
      label: 'Total Amount Due',
      value: INR_FORMATTER.format(summary.totalAmountDue || 0),
    },
    {
      label: 'Total Amount Collected',
      value: INR_FORMATTER.format(summary.totalAmountCollected || 0),
    },
    {
      label: 'Pending Collection',
      value: INR_FORMATTER.format(summary.pendingCollection || 0),
    },
    {
      label: 'Overdue Collection',
      value: INR_FORMATTER.format(summary.overdueCollection || 0),
    },
  ]

  const perfColumns = [
    {
      key: 'collectorName',
      label: 'Collector Name',
      cellClassName: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
    },
    {
      key: 'assignedCustomers',
      label: 'Assigned Customers',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
    },
    {
      key: 'assignedActiveLoans',
      label: 'Assigned Active Loans',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
    },
    {
      key: 'totalAmountDue',
      label: 'Total Amount Due',
      cellClassName: 'truncate px-4 py-3 text-center font-medium tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.totalAmountDue || 0),
    },
    {
      key: 'totalAmountCollected',
      label: 'Total Amount Collected',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.totalAmountCollected || 0),
    },
    {
      key: 'pendingCollection',
      label: 'Pending Collection',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.pendingCollection || 0),
    },
    {
      key: 'overdueCollection',
      label: 'Overdue Collection',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.overdueCollection || 0),
    },
  ]

  const detailColumns = [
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
  ]

  const printProps = buildReportPrintProps('collector-performance', printData, {
    collectorId,
  })

  return (
    <ReportPageShell
      title="Collector Performance Reports"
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
          hasExtraReset={!isCollectorUser && collectorId !== 'all'}
          onReset={() => {
            setPreset('all')
            setDateFrom('')
            setDateTo('')
            setCollectorId('all')
            setPage(1)
          }}
        >
          {!isCollectorUser ? (
            <select
              aria-label="Select collector"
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
        title="Collector Performance Summary"
        columns={perfColumns}
        rows={data?.items || []}
        isLoading={isLoading}
        errorMessage={errorMessage}
        emptyMessage="No collector records found."
        onRetry={retry}
        onRowClick={
          !isCollectorUser
            ? (row) => {
                setCollectorId(String(row.collectorId))
                setPage(1)
              }
            : null
        }
        minWidthClass="min-w-[910px]"
      />

      {selectedCollectorId ? (
        <ReportEqualTable
          title="Detailed Collection Records"
          columns={detailColumns}
          rows={detailRecords}
          isLoading={isLoading}
          errorMessage={errorMessage}
          emptyMessage="No collection records for this collector in the selected period."
          onRetry={retry}
          pagination={data?.detailPagination}
          onPageChange={setPage}
          minWidthClass="min-w-[820px]"
        />
      ) : null}
    </ReportPageShell>
  )
}
