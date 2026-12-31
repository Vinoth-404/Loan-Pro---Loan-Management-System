import { useState } from 'react'
import ReportPrintDocument from '../../components/reports/ReportPrintDocument'
import {
  ReportDateFilterControls,
  ReportEqualTable,
  ReportMetricGrid,
  ReportPageShell,
} from '../../components/reports/ReportShell'
import { useReportData, useReportPrint } from '../../hooks/useReportData'
import { INR_FORMATTER } from '../../utils/loanFormat'
import { buildReportPrintProps } from '../../utils/reportPrintConfig'

export default function ProfitLossReportPage() {
  const [preset, setPreset] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  const reportParams = {
    preset,
    dateFrom: preset === 'custom' ? dateFrom : '',
    dateTo: preset === 'custom' ? dateTo : '',
  }

  const {
    data,
    isLoading,
    errorMessage,
    exportingFormat,
    exportError,
    retry,
    handleExport,
  } = useReportData('profit-loss', reportParams)

  const { printData, isPreparingPrint, handlePrint } = useReportPrint({
    reportKey: 'profit-loss',
    params: reportParams,
    data,
  })

  const summary = data?.summary || {}
  const canExport = Boolean(data?.permissions?.canExport)

  const metrics = [
    {
      label: 'Total Interest Income',
      value: INR_FORMATTER.format(summary.totalInterestIncome || 0),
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
      label: 'Total Expenses',
      value: INR_FORMATTER.format(summary.totalExpenses || 0),
    },
    {
      label: 'Net Profit / Loss',
      value: INR_FORMATTER.format(summary.netProfitLoss || 0),
    },
  ]

  const columns = [
    {
      key: 'monthLabel',
      label: 'Month',
      cellClassName: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
    },
    {
      key: 'interestIncome',
      label: 'Interest Income',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.interestIncome || 0),
    },
    {
      key: 'processingFeeIncome',
      label: 'Processing Fees',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.processingFeeIncome || 0),
    },
    {
      key: 'otherIncome',
      label: 'Other Income',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.otherIncome || 0),
    },
    {
      key: 'totalIncome',
      label: 'Total Income',
      cellClassName: 'truncate px-4 py-3 text-center font-medium tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.totalIncome || 0),
    },
    {
      key: 'totalExpenses',
      label: 'Total Expenses',
      cellClassName: 'truncate px-4 py-3 text-center tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.totalExpenses || 0),
    },
    {
      key: 'netProfitLoss',
      label: 'Net Profit / Loss',
      cellClassName: 'truncate px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
      render: (row) => INR_FORMATTER.format(row.netProfitLoss || 0),
    },
  ]

  const printProps = buildReportPrintProps('profit-loss', printData)

  return (
    <ReportPageShell
      title="Profit & Loss Reports"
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
          onPresetChange={setPreset}
          onDateFromChange={setDateFrom}
          onDateToChange={setDateTo}
          onReset={() => {
            setPreset('all')
            setDateFrom('')
            setDateTo('')
          }}
        />
      }
    >
      <ReportMetricGrid metrics={metrics} isLoading={isLoading} />
      <ReportEqualTable
        title="Monthly Breakdown"
        columns={columns}
        rows={data?.items || []}
        isLoading={isLoading}
        errorMessage={errorMessage}
        emptyMessage="No income or expense entries recorded for the selected period."
        onRetry={retry}
        minWidthClass="min-w-[910px]"
      />
    </ReportPageShell>
  )
}
