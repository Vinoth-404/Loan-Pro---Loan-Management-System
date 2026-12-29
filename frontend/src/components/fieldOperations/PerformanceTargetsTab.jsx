import { useCallback, useEffect, useState } from 'react'
import { Target } from 'lucide-react'
import {
  getFieldPerformanceOverview,
  getFieldPerformanceReport,
  setCollectorTarget,
} from '../../services/fieldOperationsService'
import { extractApiError } from '../../services/api'
import { formatLoanDate, INR_FORMATTER } from '../../utils/loanFormat'
import { getCollectorTodayYmd } from '../../utils/collectorPortalData'
import { AppEmptyState, AppErrorState, AppLoadingState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

function MetricTile({ label, value, helper }) {
  return (
    <div className={APP_UI.metricCard}>
      <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
        {label}
      </p>
      <p className="mt-2.5 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
        {value}
      </p>
      {helper ? <p className="mt-1.5 text-[11px] text-[#6B7280]">{helper}</p> : null}
    </div>
  )
}

export default function PerformanceTargetsTab({
  isAdminOrManager = false,
  canEditTargets = false,
  canViewReports = false,
  refreshToken = 0,
}) {
  const todayYmd = getCollectorTodayYmd()
  const [businessDate, setBusinessDate] = useState(todayYmd)
  const [collectorFilter, setCollectorFilter] = useState('all')
  const [overview, setOverview] = useState(null)
  const [loadingOverview, setLoadingOverview] = useState(true)
  const [overviewError, setOverviewError] = useState('')

  const [reportFrom, setReportFrom] = useState(() => {
    const dt = new Date()
    dt.setDate(dt.getDate() - 6)
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(dt)
  })
  const [reportTo, setReportTo] = useState(todayYmd)
  const [reportData, setReportData] = useState(null)
  const [loadingReport, setLoadingReport] = useState(false)
  const [reportError, setReportError] = useState('')

  const [banner, setBanner] = useState(null)
  const [targetModalCollector, setTargetModalCollector] = useState(null)
  const [targetAmountInput, setTargetAmountInput] = useState('')
  const [targetCountInput, setTargetCountInput] = useState('')
  const [targetDateInput, setTargetDateInput] = useState(todayYmd)
  const [targetNotesInput, setTargetNotesInput] = useState('')
  const [savingTarget, setSavingTarget] = useState(false)
  const [targetFormError, setTargetFormError] = useState('')

  const loadOverview = useCallback(
    async (signal) => {
      setLoadingOverview(true)
      setOverviewError('')
      try {
        const res = await getFieldPerformanceOverview(
          {
            date: businessDate,
            collectorId: isAdminOrManager ? collectorFilter : undefined,
          },
          signal
        )
        if (!signal?.aborted) setOverview(res)
      } catch (err) {
        if (!signal?.aborted) {
          setOverviewError(extractApiError(err, 'Failed to load performance overview.'))
        }
      } finally {
        if (!signal?.aborted) setLoadingOverview(false)
      }
    },
    [businessDate, collectorFilter, isAdminOrManager]
  )

  const loadReport = useCallback(
    async (signal) => {
      if (!canViewReports) return
      setLoadingReport(true)
      setReportError('')
      try {
        const res = await getFieldPerformanceReport(
          {
            dateFrom: reportFrom,
            dateTo: reportTo,
            collectorId: isAdminOrManager ? collectorFilter : undefined,
          },
          signal
        )
        if (!signal?.aborted) setReportData(res)
      } catch (err) {
        if (!signal?.aborted) {
          setReportError(extractApiError(err, 'Failed to load performance report.'))
        }
      } finally {
        if (!signal?.aborted) setLoadingReport(false)
      }
    },
    [canViewReports, reportFrom, reportTo, collectorFilter, isAdminOrManager]
  )

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (active) loadOverview(controller.signal)
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [loadOverview, refreshToken])

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (active) loadReport(controller.signal)
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [loadReport, refreshToken])

  const openTargetModal = (collector) => {
    setTargetModalCollector(collector)
    setTargetAmountInput(String(collector?.targetAmount ?? ''))
    setTargetCountInput(
      collector?.targetCollectionsCount !== null &&
        collector?.targetCollectionsCount !== undefined
        ? String(collector.targetCollectionsCount)
        : ''
    )
    setTargetDateInput(businessDate)
    setTargetNotesInput('')
    setTargetFormError('')
  }

  const handleSaveTarget = async (e) => {
    e.preventDefault()
    if (!targetModalCollector) return
    setSavingTarget(true)
    setTargetFormError('')
    try {
      const res = await setCollectorTarget({
        collectorId: targetModalCollector.collectorId,
        targetAmount: Number(targetAmountInput || 0),
        targetCollectionsCount: targetCountInput === '' ? null : Number(targetCountInput),
        effectiveDate: targetDateInput,
        notes: targetNotesInput.trim(),
      })
      setTargetModalCollector(null)
      setBanner({
        tone: 'info',
        message: res?.message || 'Daily target saved successfully.',
      })
      loadOverview()
      loadReport()
    } catch (err) {
      setTargetFormError(extractApiError(err, 'Failed to save collector daily target.'))
    } finally {
      setSavingTarget(false)
    }
  }

  const metrics = overview?.metrics
  const collectors = overview?.collectors || []

  return (
    <div className="flex flex-col gap-5">
      <StatusBanner tone={banner?.tone} message={banner?.message} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4">
        <div className={APP_UI.filterGroup}>
          <label className="flex items-center gap-2 text-xs font-medium text-[#111111]">
            <span>Business Date (IST)</span>
            <input
              type="date"
              value={businessDate}
              onChange={(e) => setBusinessDate(e.target.value)}
              className={APP_UI.filterDate}
            />
          </label>

          {isAdminOrManager ? (
            <select
              aria-label="Select collector for performance"
              value={collectorFilter}
              onChange={(e) => setCollectorFilter(e.target.value)}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Collectors</option>
              {collectors.map((c) => (
                <option key={c.collectorId} value={c.collectorId}>
                  {c.collectorName}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <span className="text-xs text-[#6B7280]">
          Confirmed payments only · Advances separated from due-today fulfillment
        </span>
      </div>

      {loadingOverview ? (
        <AppLoadingState message="Computing field performance..." />
      ) : overviewError ? (
        <AppErrorState message={overviewError} onRetry={() => loadOverview()} />
      ) : metrics ? (
        <>
          <section className={APP_UI.kpiGrid3}>
            <MetricTile
              label="Assigned Customers"
              value={String(metrics.assignedCustomersCount || 0)}
              helper="Active assigned portfolio"
            />
            <MetricTile
              label="Today's Due Amount"
              value={INR_FORMATTER.format(metrics.todaysDueAmount || 0)}
              helper={`Remaining due: ${INR_FORMATTER.format(metrics.todaysDueRemaining || 0)}`}
            />
            <MetricTile
              label="Today's Collection Target"
              value={INR_FORMATTER.format(metrics.todaysTargetAmount || 0)}
              helper={
                metrics.targetCollectionsCount !== null &&
                metrics.targetCollectionsCount !== undefined
                  ? `Target receipts: ${metrics.targetCollectionsCount}`
                  : 'Configured daily target'
              }
            />
            <MetricTile
              label="Today's Actual Collection"
              value={INR_FORMATTER.format(metrics.actualCollection || 0)}
              helper={`Due/Overdue: ${INR_FORMATTER.format(metrics.dueAndOverdueCollected || 0)} · Advance: ${INR_FORMATTER.format(metrics.advanceCollected || 0)}`}
            />
            <MetricTile
              label="Remaining Target"
              value={INR_FORMATTER.format(metrics.remainingTarget || 0)}
              helper={
                metrics.achievementPercentage !== null
                  ? `Target Achievement: ${metrics.achievementPercentage}%`
                  : 'No target configured'
              }
            />
            <MetricTile
              label="Execution Summary"
              value={`${metrics.successfulCollectionsCount || 0} Paid · ${metrics.missedCollectionsCount || 0} Missed`}
              helper={`Pending Today: ${metrics.pendingDueTodayCount || 0} · Follow-ups: ${metrics.pendingFollowUpsCount || 0}`}
            />
          </section>

          <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-2.5 text-xs text-[#4B5563]">
            <strong>Due Fulfillment % (excluding advance payments):</strong>{' '}
            <span className="font-semibold text-[#111111]">
              {metrics.dueFulfillmentPercentage ?? 0}%
            </span>{' '}
            ({INR_FORMATTER.format(metrics.dueTodayCollectedOnTime || 0)} collected on due-today installments).
          </div>
        </>
      ) : null}

      {isAdminOrManager && collectors.length > 0 ? (
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.sectionCardHeader}>
            <h2 className="text-sm font-semibold text-[#111111]">
              Collector Daily Target Configuration
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-left">
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th className={APP_UI.tableHeadCell}>Collector</th>
                  <th className={APP_UI.tableHeadCell}>Status</th>
                  <th className={APP_UI.tableHeadCellRight}>Daily Target Amount</th>
                  <th className={APP_UI.tableHeadCell}>Target Count</th>
                  <th className={APP_UI.tableHeadCell}>Effective From</th>
                  <th className={APP_UI.tableHeadCellRight}>Action</th>
                </tr>
              </thead>
              <tbody className={APP_UI.tableBody}>
                {collectors.map((c) => (
                  <tr key={c.collectorId} className={APP_UI.tableBodyRow}>
                    <td className="px-4 py-3 font-medium text-[#111111]">
                      {c.collectorName}
                      <span className="ml-2 text-[11px] text-[#6B7280]">@{c.collectorUsername}</span>
                    </td>
                    <td className={APP_UI.tableCell}>{c.collectorStatus}</td>
                    <td className={APP_UI.tableCellAmount}>
                      {INR_FORMATTER.format(c.targetAmount || 0)}
                    </td>
                    <td className={APP_UI.tableCell}>
                      {c.targetCollectionsCount !== null &&
                      c.targetCollectionsCount !== undefined
                        ? c.targetCollectionsCount
                        : '—'}
                    </td>
                    <td className={APP_UI.tableCell}>
                      {c.effectiveDate ? formatLoanDate(c.effectiveDate) : 'Default (₹0.00)'}
                    </td>
                    <td className={APP_UI.tableCellActions}>
                      {canEditTargets ? (
                        <button
                          type="button"
                          onClick={() => openTargetModal(c)}
                          className={APP_UI.rowBtn}
                        >
                          <Target className="h-3.5 w-3.5" aria-hidden="true" />
                          Set Target
                        </button>
                      ) : (
                        <span className="text-xs text-[#9CA3AF]">Read-only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {canViewReports ? (
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.sectionCardHeader}>
            <h2 className="text-sm font-semibold text-[#111111]">
              Date-wise & Collector-wise Performance Report
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Report from date"
                value={reportFrom}
                onChange={(e) => setReportFrom(e.target.value)}
                className={APP_UI.filterDate}
              />
              <span className="text-xs text-[#6B7280]">to</span>
              <input
                type="date"
                aria-label="Report to date"
                value={reportTo}
                onChange={(e) => setReportTo(e.target.value)}
                className={APP_UI.filterDate}
              />
            </div>
          </div>

          {loadingReport ? (
            <AppLoadingState message="Loading performance report..." />
          ) : reportError ? (
            <AppErrorState message={reportError} onRetry={() => loadReport()} />
          ) : (
            <div className="flex flex-col divide-y divide-[#E5E7EB]">
              <div className="p-4">
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                  Collector-wise Summary ({reportFrom} to {reportTo})
                </h3>
                {!reportData?.collectorRows?.length ? (
                  <AppEmptyState message="No collector summary rows found." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[780px] border-collapse text-left">
                      <thead>
                        <tr className={APP_UI.tableHeadRow}>
                          <th className={APP_UI.tableHeadCell}>Collector</th>
                          <th className={APP_UI.tableHeadCellRight}>Due Amount</th>
                          <th className={APP_UI.tableHeadCellRight}>Actual Collected</th>
                          <th className={APP_UI.tableHeadCellRight}>Advance Included</th>
                          <th className={APP_UI.tableHeadCellRight}>Target Achievement</th>
                          <th className={APP_UI.tableHeadCellRight}>Success / Missed</th>
                          <th className={APP_UI.tableHeadCellRight}>Visits</th>
                        </tr>
                      </thead>
                      <tbody className={APP_UI.tableBody}>
                        {reportData.collectorRows.map((row) => (
                          <tr key={row.collectorId} className={APP_UI.tableBodyRow}>
                            <td className={APP_UI.tableCellStrong}>{row.collectorName}</td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(row.dueAmount || 0)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(row.actualCollection || 0)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(row.advanceCollected || 0)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {row.achievementPercentage !== null
                                ? `${row.achievementPercentage}%`
                                : '—'}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-[#111111]">
                              {row.successfulCount} / {row.missedCount}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-[#111111]">
                              {row.visitsCount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="p-4">
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                  Date-wise Breakdown
                </h3>
                {!reportData?.dailyRows?.length ? (
                  <AppEmptyState message="No activity recorded in this date range." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[780px] border-collapse text-left">
                      <thead>
                        <tr className={APP_UI.tableHeadRow}>
                          <th className={APP_UI.tableHeadCell}>Date</th>
                          <th className={APP_UI.tableHeadCell}>Collector</th>
                          <th className={APP_UI.tableHeadCellRight}>Target</th>
                          <th className={APP_UI.tableHeadCellRight}>Due</th>
                          <th className={APP_UI.tableHeadCellRight}>Actual Collected</th>
                          <th className={APP_UI.tableHeadCellRight}>Achievement %</th>
                          <th className={APP_UI.tableHeadCellRight}>Visits</th>
                        </tr>
                      </thead>
                      <tbody className={APP_UI.tableBody}>
                        {reportData.dailyRows.map((d) => (
                          <tr
                            key={`${d.businessDate}-${d.collectorId}`}
                            className={APP_UI.tableBodyRow}
                          >
                            <td className="whitespace-nowrap px-4 py-3 text-xs text-[#111111]">
                              {formatLoanDate(d.businessDate)}
                            </td>
                            <td className={APP_UI.tableCellStrong}>{d.collectorName}</td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(d.targetAmount || 0)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(d.dueAmount || 0)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(d.actualCollection || 0)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {d.achievementPercentage !== null
                                ? `${d.achievementPercentage}%`
                                : '—'}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-[#111111]">
                              {d.visitsCount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      ) : null}

      <ModalShell
        isOpen={Boolean(targetModalCollector)}
        title={`Configure Daily Target · ${targetModalCollector?.collectorName || ''}`}
        size="sm"
        disabled={savingTarget}
        onClose={() => setTargetModalCollector(null)}
      >
        <form onSubmit={handleSaveTarget} className={APP_UI.modalFormCompact}>
          <StatusBanner tone="error" message={targetFormError} />

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#111111]">
              Daily Target Amount (₹) *
            </label>
            <input
              type="number"
              required
              min="0"
              step="0.01"
              value={targetAmountInput}
              onChange={(e) => setTargetAmountInput(e.target.value)}
              className={APP_UI.filterControl + ' sm:w-full'}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#111111]">
                Target Collections Count
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={targetCountInput}
                onChange={(e) => setTargetCountInput(e.target.value)}
                placeholder="Optional"
                className={APP_UI.filterControl + ' sm:w-full'}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#111111]">
                Effective Date *
              </label>
              <input
                type="date"
                required
                value={targetDateInput}
                onChange={(e) => setTargetDateInput(e.target.value)}
                className={APP_UI.filterControl + ' sm:w-full'}
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#111111]">
              Notes (Optional)
            </label>
            <input
              type="text"
              maxLength={255}
              value={targetNotesInput}
              onChange={(e) => setTargetNotesInput(e.target.value)}
              placeholder="e.g. Month-end collection target"
              className={APP_UI.filterControl + ' sm:w-full'}
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
            <button
              type="button"
              disabled={savingTarget}
              onClick={() => setTargetModalCollector(null)}
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingTarget}
              className={APP_UI.btnPrimary}
            >
              {savingTarget ? 'Saving...' : 'Save Target'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  )
}
