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

export default function PendingOverdueReportPage() {
  const { user } = useAuth()
  const isCollectorUser = user?.role === 'Collector'

  const [preset, setPreset] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [statusType, setStatusType] = useState('all')
  const [collectorId, setCollectorId] = useState('all')
  const [page, setPage] = useState(1)

  const reportParams = {
    preset,
    dateFrom: preset === 'custom' ? dateFrom : '',
    dateTo: preset === 'custom' ? dateTo : '',
    statusType,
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
  } = useReportData('pending-overdue', reportParams)

  const { printData, isPreparingPrint, handlePrint } = useReportPrint({
    reportKey: 'pending-overdue',
    params: reportParams,
    data,
  })

  const summary = data?.summary || {}
  const collectors = data?.metadata?.collectors || []
  const canExport = Boolean(data?.permissions?.canExport)

  const metrics = [
    {
      label: 'Total Pending Amount',
      value: INR_FORMATTER.format(summary.totalPendingAmount || 0),
    },
    {
      label: 'Total Overdue Amount',
      value: INR_FORMATTER.format(summary.totalOverdueAmount || 0),
    },
    {
      label: 'Pending Installments',
      value: String(summary.pendingInstallments ?? 0),
    },
    {
      label: 'Overdue Installments',
      value: String(summary.overdueInstallments ?? 0),
    },
  ]

  const columns = [
    {
      key: 'customerName',
      label: 'Customer Name',
      cellClassName: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
    },
    {
      key: 'mobileNumber',
      label: 'Mobile Number',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#4B5563]',
    },
    {
      key: 'loanCode',
      label: 'Loan ID',
      cellClassName: 'truncate px-4 py-3 text-center font-mono font-semibold text-[#111111]',
    },
    {
      key: 'dueDate',
      label: 'Due Date',
      render: (row) => formatLoanDate(row.dueDate),
    },
    {
      key: 'daysOverdue',
      label: 'Days Overdue',
      render: (row) =>
        row.statusKind === 'Overdue' ? (
          <span className="inline-flex items-center rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-medium text-white tabular-nums">
            {row.daysOverdue}d Overdue
          </span>
        ) : (
          <span className="inline-flex items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#4B5563]">
            Pending (0)
          </span>
        ),
    },
    {
      key: 'outstandingAmount',
      label: 'Outstanding Amount',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.outstandingAmount || 0),
    },
    { key: 'assignedCollectorName', label: 'Assigned Collector' },
  ]

  const printProps = buildReportPrintProps('pending-overdue', printData, {
    statusType,
    collectorId,
  })

  return (
    <ReportPageShell
      title="Pending & Overdue Reports"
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
          hasExtraReset={statusType !== 'all' || collectorId !== 'all'}
          onReset={() => {
            setPreset('all')
            setDateFrom('')
            setDateTo('')
            setStatusType('all')
            setCollectorId('all')
            setPage(1)
          }}
        >
          <select
            aria-label="Filter by installment type"
            value={statusType}
            onChange={(e) => {
              setStatusType(e.target.value)
              setPage(1)
            }}
            className={APP_UI.filterSelectAuto}
          >
            <option value="all">Pending &amp; Overdue</option>
            <option value="pending">Pending Only</option>
            <option value="overdue">Overdue Only</option>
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
        emptyMessage="No pending or overdue installments found."
        onRetry={retry}
        pagination={data?.pagination}
        onPageChange={setPage}
        minWidthClass="min-w-[910px]"
      />
    </ReportPageShell>
  )
}
