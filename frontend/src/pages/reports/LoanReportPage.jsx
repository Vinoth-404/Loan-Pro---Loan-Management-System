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

const LOAN_STATUS_OPTIONS = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Disbursement Pending',
  'Disbursed',
  'Active',
  'Closed',
  'Rejected',
  'Cancelled',
]

export default function LoanReportPage() {
  const [preset, setPreset] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [loanTypeId, setLoanTypeId] = useState('all')
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(1)

  const reportParams = {
    preset,
    dateFrom: preset === 'custom' ? dateFrom : '',
    dateTo: preset === 'custom' ? dateTo : '',
    loanTypeId,
    status,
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
  } = useReportData('loans', reportParams)

  const { printData, isPreparingPrint, handlePrint } = useReportPrint({
    reportKey: 'loans',
    params: reportParams,
    data,
  })

  const summary = data?.summary || {}
  const loanTypes = data?.metadata?.loanTypes || []
  const canExport = Boolean(data?.permissions?.canExport)

  const metrics = [
    { label: 'Total Loans', value: String(summary.totalLoans ?? 0) },
    { label: 'Active Loans', value: String(summary.activeLoans ?? 0) },
    { label: 'Closed Loans', value: String(summary.closedLoans ?? 0) },
    { label: 'Rejected Loans', value: String(summary.rejectedLoans ?? 0) },
    {
      label: 'Disbursed Amount',
      value: INR_FORMATTER.format(summary.disbursedAmount || 0),
    },
    {
      label: 'Outstanding Principal',
      value: INR_FORMATTER.format(summary.outstandingPrincipal || 0),
    },
  ]

  const columns = [
    {
      key: 'loanCode',
      label: 'Loan ID',
      cellClassName: 'truncate px-4 py-3 text-center font-mono font-semibold text-[#111111]',
    },
    {
      key: 'customerName',
      label: 'Customer Name',
      cellClassName: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
    },
    { key: 'loanType', label: 'Loan Type' },
    {
      key: 'loanAmount',
      label: 'Loan Amount',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.loanAmount || 0),
    },
    {
      key: 'disbursedDate',
      label: 'Disbursed Date',
      render: (row) =>
        row.disbursedDate ? formatLoanDate(row.disbursedDate) : '—',
    },
    {
      key: 'loanStatus',
      label: 'Loan Status',
      render: (row) => (
        <span className="inline-flex max-w-full truncate items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
          {row.loanStatus}
        </span>
      ),
    },
    {
      key: 'outstandingBalance',
      label: 'Outstanding Balance',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.outstandingBalance || 0),
    },
  ]

  const printProps = buildReportPrintProps('loans', printData, {
    loanTypeId,
    status,
  })

  return (
    <ReportPageShell
      title="Loan Reports"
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
          hasExtraReset={loanTypeId !== 'all' || status !== 'all'}
          onReset={() => {
            setPreset('all')
            setDateFrom('')
            setDateTo('')
            setLoanTypeId('all')
            setStatus('all')
            setPage(1)
          }}
        >
          <select
            aria-label="Filter by loan type"
            value={loanTypeId}
            onChange={(e) => {
              setLoanTypeId(e.target.value)
              setPage(1)
            }}
            className={APP_UI.filterSelectAuto}
          >
            <option value="all">All Loan Types</option>
            {loanTypes.map((lt) => (
              <option key={lt.id} value={lt.id}>
                {lt.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by loan status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setPage(1)
            }}
            className={APP_UI.filterSelectAuto}
          >
            <option value="all">All Statuses</option>
            {LOAN_STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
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
        emptyMessage="No loans match the selected filters."
        onRetry={retry}
        pagination={data?.pagination}
        onPageChange={setPage}
        minWidthClass="min-w-[910px]"
      />
    </ReportPageShell>
  )
}
