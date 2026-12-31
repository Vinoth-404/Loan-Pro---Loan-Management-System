import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Printer,
  X,
} from 'lucide-react'
import AdminLayout from '../dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import { useAuth } from '../../hooks/useAuth'
import StatusBanner from '../ui/StatusBanner'
import { getPortalBasePath } from '../../utils/portalPaths'

const DATE_PRESET_OPTIONS = [
  { value: 'all', label: 'All Time' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'year', label: 'This Year' },
  { value: 'custom', label: 'Custom Date Range' },
]

export function ReportPageShell({
  title,
  dateRange = null,
  canExport = false,
  exportingFormat = '',
  onExport,
  onPrint = null,
  isPreparingPrint = false,
  printContent = null,
  errorMessage = '',
  exportError = '',
  filterBar = null,
  topTabs = null,
  children,
}) {
  const { user } = useAuth()
  const reportsHomePath = `${getPortalBasePath(user?.role)}/reports`
  const periodLabel =
    dateRange?.dateFrom || dateRange?.dateTo
      ? `${dateRange.dateFrom || 'Start'} to ${dateRange.dateTo || 'Present'}`
      : 'All Dates'

  return (
    <AdminLayout title={title}>
      <div className={`${APP_UI.pageContainer} print:block print:max-w-none print:gap-0`}>
        {/* Navigation & Export Toolbar */}
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <Link
              to={reportsHomePath}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#FAFAFA] sm:h-9"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Reports</span>
            </Link>
            <h2 className={APP_UI.pageTitle}>{title}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canExport ? (
              <>
                <button
                  type="button"
                  disabled={Boolean(exportingFormat) || isPreparingPrint}
                  onClick={() => onExport?.('excel')}
                  className={APP_UI.btnSecondary}
                >
                  {exportingFormat === 'excel' ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <FileSpreadsheet
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                  )}
                  <span>Export Excel</span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(exportingFormat) || isPreparingPrint}
                  onClick={() => onExport?.('pdf')}
                  className={APP_UI.btnSecondary}
                >
                  {exportingFormat === 'pdf' ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Export PDF</span>
                </button>
              </>
            ) : null}

            <button
              type="button"
              disabled={isPreparingPrint}
              onClick={() => (onPrint ? onPrint() : window.print())}
              className={APP_UI.btnPrimary}
            >
              {isPreparingPrint ? (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isPreparingPrint ? 'Preparing Print...' : 'Print Report'}</span>
            </button>
          </div>
        </div>

        {topTabs ? <div className="print:hidden">{topTabs}</div> : null}

        {exportError ? (
          <div className="print:hidden">
            <StatusBanner
              tone="error"
              title="Export failed"
              message={exportError}
            />
          </div>
        ) : null}

        {errorMessage ? (
          <div className="print:hidden">
            <StatusBanner
              tone="error"
              title="Report loading error"
              message={errorMessage}
            />
          </div>
        ) : null}

        {filterBar ? (
          <div className={`${APP_UI.filterBar} print:hidden`}>{filterBar}</div>
        ) : null}

        <div id="printable-report-area" className="flex flex-col gap-5 print:block print:gap-0">
          {printContent ? (
            <>
              <div className="flex flex-col gap-5 print:hidden">{children}</div>
              <div className="hidden print:block">{printContent}</div>
            </>
          ) : (
            <>
              <div className="hidden border-b border-[#E5E7EB] pb-3 print:block">
                <h1 className="text-lg font-semibold text-[#111111]">{title}</h1>
                <p className="mt-0.5 text-xs text-[#6B7280]">
                  Period: {periodLabel}
                </p>
              </div>
              {children}
            </>
          )}
        </div>
      </div>
    </AdminLayout>
  )
}

export function ReportDateFilterControls({
  preset,
  dateFrom,
  dateTo,
  onPresetChange,
  onDateFromChange,
  onDateToChange,
  hasExtraReset = false,
  onReset,
  children,
}) {
  const showReset = preset !== 'all' || Boolean(dateFrom) || Boolean(dateTo) || hasExtraReset

  return (
    <div className={APP_UI.filterGroup}>
      <label htmlFor="report-preset-filter" className="sr-only">
        Date preset
      </label>
      <select
        id="report-preset-filter"
        value={preset}
        onChange={(e) => onPresetChange(e.target.value)}
        className={APP_UI.filterSelectAuto}
      >
        {DATE_PRESET_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      {preset === 'custom' ? (
        <>
          <label htmlFor="report-date-from" className="sr-only">
            From Date
          </label>
          <input
            id="report-date-from"
            type="date"
            value={dateFrom}
            onChange={(e) => onDateFromChange(e.target.value)}
            className={APP_UI.filterDate}
          />

          <label htmlFor="report-date-to" className="sr-only">
            To Date
          </label>
          <input
            id="report-date-to"
            type="date"
            value={dateTo}
            onChange={(e) => onDateToChange(e.target.value)}
            className={APP_UI.filterDate}
          />
        </>
      ) : null}

      {children}

      {showReset && onReset ? (
        <button
          type="button"
          onClick={onReset}
          className={APP_UI.filterReset}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset</span>
        </button>
      ) : null}
    </div>
  )
}

export function ReportMetricGrid({ metrics = [], isLoading = false }) {
  const colClass =
    metrics.length <= 2
      ? 'grid grid-cols-1 gap-5 sm:grid-cols-2'
      : metrics.length === 3
        ? 'grid grid-cols-1 gap-5 sm:grid-cols-3'
        : metrics.length === 4
          ? 'grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4'
          : metrics.length === 5
            ? 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-5'
            : 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3'

  return (
    <div className={colClass}>
      {metrics.map((metric) => (
        <div key={metric.label} className={APP_UI.metricCard}>
          <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
            {metric.label}
          </p>
          <p className="mt-2.5 break-words text-xl font-semibold tracking-tight tabular-nums text-[#111111] sm:mt-3 sm:text-2xl">
            {isLoading ? '—' : metric.value}
          </p>
        </div>
      ))}
    </div>
  )
}

export function ReportEqualTable({
  title = '',
  columns = [],
  rows = [],
  isLoading = false,
  errorMessage = '',
  emptyMessage = 'No records found.',
  onRetry,
  onRowClick = null,
  pagination = null,
  onPageChange = null,
  minWidthClass = 'min-w-[820px]',
}) {
  const colCount = columns.length
  const colWidth = `${100 / Math.max(colCount, 1)}%`

  return (
    <section className={APP_UI.sectionCard}>
      {title ? (
        <div className={APP_UI.sectionCardHeader}>
          <h3 className="text-sm font-semibold text-[#111111]">{title}</h3>
        </div>
      ) : null}

      {/* Mobile stacked cards (hidden in print so Print uses full table) */}
      <div className="md:hidden print:hidden">
        {isLoading ? (
          <AppLoadingState message="Loading report data..." />
        ) : errorMessage && rows.length === 0 ? (
          <AppErrorState message={errorMessage} onRetry={onRetry} />
        ) : rows.length === 0 ? (
          <AppEmptyState message={emptyMessage} />
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {rows.map((row, idx) => (
              <div
                key={row.id ?? row.monthKey ?? row.collectorId ?? idx}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`flex flex-col gap-2 p-4 text-xs ${
                  onRowClick ? 'cursor-pointer hover:bg-[#FAFAFA]' : ''
                }`}
              >
                <dl className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                  {columns.map((col, colIdx) => (
                    <div
                      key={col.key}
                      className={colIdx === 0 ? 'min-[420px]:col-span-2' : ''}
                    >
                      <dt className="text-[11px] font-medium text-[#6B7280]">
                        {col.label}
                      </dt>
                      <dd
                        className={`mt-0.5 break-words ${
                          colIdx === 0
                            ? 'text-sm font-semibold text-[#111111]'
                            : 'font-medium tabular-nums text-[#111111]'
                        }`}
                      >
                        {col.render ? col.render(row) : (row[col.key] ?? '—')}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tablet, Desktop & Print table */}
      <div className="hidden overflow-x-auto md:block print:block">
        <table
          className={`w-full ${minWidthClass} table-fixed border-collapse text-center`}
        >
          <colgroup>
            {columns.map((col) => (
              <col key={col.key} style={{ width: colWidth }} />
            ))}
          </colgroup>
          <thead>
            <tr className={APP_UI.tableHeadRow}>
              {columns.map((col) => (
                <th key={col.key} className={APP_UI.tableHeadCellCenter}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={APP_UI.tableBody}>
            {isLoading ? (
              <tr>
                <td colSpan={colCount} className="p-0">
                  <AppLoadingState message="Loading report data..." />
                </td>
              </tr>
            ) : errorMessage && rows.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="p-0">
                  <AppErrorState message={errorMessage} onRetry={onRetry} />
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="p-0">
                  <AppEmptyState message={emptyMessage} />
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => (
                <tr
                  key={row.id ?? row.monthKey ?? row.collectorId ?? idx}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`${APP_UI.tableBodyRow} ${
                    onRowClick ? 'cursor-pointer' : ''
                  }`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={
                        col.cellClassName ||
                        'truncate px-4 py-3 text-center text-[#4B5563]'
                      }
                    >
                      {col.render ? col.render(row) : (row[col.key] ?? '—')}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {pagination && pagination.total > 0 && onPageChange ? (
        <div className={`${APP_UI.paginationBar} print:hidden`}>
          <p>
            Total:{' '}
            <span className="font-medium text-[#111111]">
              {pagination.total}
            </span>
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => onPageChange(Math.max(1, pagination.page - 1))}
              className={APP_UI.rowBtn}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Previous
            </button>
            <span className="px-2 font-medium text-[#111111]">
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() =>
                onPageChange(
                  Math.min(pagination.totalPages, pagination.page + 1),
                )
              }
              className={APP_UI.rowBtn}
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
