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
import { INR_FORMATTER } from '../../utils/loanFormat'
import { buildReportPrintProps } from '../../utils/reportPrintConfig'

export default function CustomerReportPage() {
  const { user } = useAuth()
  const isCollectorUser = user?.role === 'Collector'

  const [preset, setPreset] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [status, setStatus] = useState('all')
  const [collectorId, setCollectorId] = useState('all')
  const [page, setPage] = useState(1)

  const reportParams = {
    preset,
    dateFrom: preset === 'custom' ? dateFrom : '',
    dateTo: preset === 'custom' ? dateTo : '',
    status,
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
  } = useReportData('customers', reportParams)

  const { printData, isPreparingPrint, handlePrint } = useReportPrint({
    reportKey: 'customers',
    params: reportParams,
    data,
  })

  const summary = data?.summary || {}
  const collectors = data?.metadata?.collectors || []
  const canExport = Boolean(data?.permissions?.canExport)

  const metrics = [
    { label: 'Total Customers', value: String(summary.totalCustomers ?? 0) },
    { label: 'Active Borrowers', value: String(summary.activeBorrowers ?? 0) },
    {
      label: 'Customers with Active Loans',
      value: String(summary.customersWithActiveLoans ?? 0),
    },
    {
      label: 'Customers with Closed Loans',
      value: String(summary.customersWithClosedLoans ?? 0),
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
      key: 'totalLoans',
      label: 'Total Loans',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
    },
    {
      key: 'totalBorrowed',
      label: 'Total Borrowed',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.totalBorrowed || 0),
    },
    {
      key: 'outstandingBalance',
      label: 'Outstanding Balance',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.outstandingBalance || 0),
    },
    {
      key: 'customerStatus',
      label: 'Customer Status',
      render: (row) => (
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
            row.customerStatus === 'Active'
              ? 'bg-[#111111] text-white'
              : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
          }`}
        >
          {row.customerStatus}
        </span>
      ),
    },
  ]

  const printProps = buildReportPrintProps('customers', printData, {
    status,
    collectorId,
  })

  return (
    <ReportPageShell
      title="Customer Reports"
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
          hasExtraReset={status !== 'all' || collectorId !== 'all'}
          onReset={() => {
            setPreset('all')
            setDateFrom('')
            setDateTo('')
            setStatus('all')
            setCollectorId('all')
            setPage(1)
          }}
        >
          <select
            aria-label="Filter by customer status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setPage(1)
            }}
            className={APP_UI.filterSelectAuto}
          >
            <option value="all">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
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
              <option value="unassigned">Unassigned</option>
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
        emptyMessage="No customer records found for the selected filters."
        onRetry={retry}
        pagination={data?.pagination}
        onPageChange={setPage}
        minWidthClass="min-w-[820px]"
      />
    </ReportPageShell>
  )
}
