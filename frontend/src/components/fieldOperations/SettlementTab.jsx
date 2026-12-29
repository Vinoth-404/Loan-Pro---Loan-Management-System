import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, FileSearch, ShieldAlert } from 'lucide-react'
import {
  adjustApprovedSettlement,
  getSettlementDetails,
  getSettlementPreview,
  getSettlements,
  reviewSettlement,
  saveOrSubmitSettlement,
} from '../../services/fieldOperationsService'
import { extractApiError } from '../../services/api'
import { formatLoanDate, INR_FORMATTER } from '../../utils/loanFormat'
import { getCollectorTodayYmd } from '../../utils/collectorPortalData'
import { AppEmptyState, AppErrorState, AppLoadingState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

function getSettlementBadgeClass(status) {
  if (status === 'Approved') return 'bg-[#111111] text-white'
  if (status === 'Submitted' || status === 'Under Review') {
    return 'border border-[#111111] bg-white text-[#111111]'
  }
  if (status === 'Rejected' || status === 'Reconciliation Required') {
    return 'border border-[#111111] bg-[#F3F4F6] font-semibold text-[#111111]'
  }
  return 'border border-[#E5E7EB] bg-white text-[#4B5563]'
}

function formatSignedDifference(amount) {
  const num = Number(amount || 0)
  if (num > 0) return `+${INR_FORMATTER.format(num)}`
  if (num < 0) return `-${INR_FORMATTER.format(Math.abs(num))}`
  return INR_FORMATTER.format(0)
}

export default function SettlementTab({
  collectors = [],
  isAdminOrManager = false,
  canCreate = false,
  canReview = false,
  refreshToken = 0,
}) {
  const todayYmd = getCollectorTodayYmd()
  const [businessDate, setBusinessDate] = useState(todayYmd)

  // Collector preview + handover state
  const [preview, setPreview] = useState(null)
  const [loadingPreview, setLoadingPreview] = useState(!isAdminOrManager)
  const [previewError, setPreviewError] = useState('')
  const [actualCash, setActualCash] = useState('0')
  const [discrepancyReason, setDiscrepancyReason] = useState('')
  const [submittingForm, setSubmittingForm] = useState(false)
  const [banner, setBanner] = useState(null)

  // Manager / Admin handover queue & history state
  const [managerView, setManagerView] = useState('pending')
  const [collectorFilter, setCollectorFilter] = useState('all')
  const [handovers, setHandovers] = useState([])
  const [loadingHandovers, setLoadingHandovers] = useState(isAdminOrManager)
  const [handoversError, setHandoversError] = useState('')
  const [confirmingId, setConfirmingId] = useState(null)

  // Discrepancy prompt modal
  const [discrepancyTarget, setDiscrepancyTarget] = useState(null)
  const [discrepancyNote, setDiscrepancyNote] = useState('')
  const [discrepancySaving, setDiscrepancySaving] = useState(false)
  const [discrepancyModalError, setDiscrepancyModalError] = useState('')

  // Audit trail & authorized adjustment modals
  const [detailModalData, setDetailModalData] = useState(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [adjustTarget, setAdjustTarget] = useState(null)
  const [adjustCash, setAdjustCash] = useState('')
  const [adjustReason, setAdjustReason] = useState('')
  const [adjustSaving, setAdjustSaving] = useState(false)
  const [adjustError, setAdjustError] = useState('')

  const loadCollectorPreview = useCallback(
    async (signal) => {
      if (isAdminOrManager) return
      setLoadingPreview(true)
      setPreviewError('')
      try {
        const res = await getSettlementPreview({ businessDate }, signal)
        if (!signal?.aborted) {
          setPreview(res)
          if (res?.settlement) {
            setActualCash(String(res.settlement.actualCashHandedOver ?? 0))
            setDiscrepancyReason(res.settlement.discrepancyReason || '')
          } else {
            setActualCash(String(res?.expected?.expectedCashAmount ?? 0))
            setDiscrepancyReason('')
          }
        }
      } catch (err) {
        if (!signal?.aborted) {
          setPreviewError(extractApiError(err, 'Failed to load collection summary.'))
        }
      } finally {
        if (!signal?.aborted) setLoadingPreview(false)
      }
    },
    [businessDate, isAdminOrManager]
  )

  const loadManagerHandovers = useCallback(
    async (signal) => {
      if (!isAdminOrManager) return
      setLoadingHandovers(true)
      setHandoversError('')
      try {
        const res = await getSettlements(
          {
            status: managerView === 'pending' ? 'Submitted' : 'all',
            collectorId: collectorFilter,
            limit: 30,
          },
          signal
        )
        if (!signal?.aborted) {
          setHandovers(res?.items || [])
        }
      } catch (err) {
        if (!signal?.aborted) {
          setHandoversError(extractApiError(err, 'Failed to load cash handovers.'))
        }
      } finally {
        if (!signal?.aborted) setLoadingHandovers(false)
      }
    },
    [isAdminOrManager, managerView, collectorFilter]
  )

  useEffect(() => {
    if (isAdminOrManager) return undefined
    let active = true
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (active) loadCollectorPreview(controller.signal)
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [isAdminOrManager, loadCollectorPreview, refreshToken])

  useEffect(() => {
    if (!isAdminOrManager) return undefined
    let active = true
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (active) loadManagerHandovers(controller.signal)
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [isAdminOrManager, loadManagerHandovers, refreshToken])

  const cashDifference = useMemo(() => {
    const expectedCash = Number(preview?.expected?.expectedCashAmount || 0)
    const handedOver = Number(actualCash || 0)
    return Number((handedOver - expectedCash).toFixed(2))
  }, [preview, actualCash])

  const hasCashMismatch = cashDifference !== 0
  const existingSettlement = preview?.settlement || null
  const isLocked =
    existingSettlement?.status === 'Approved' ||
    existingSettlement?.status === 'Submitted' ||
    existingSettlement?.status === 'Under Review'
  const canSubmitCash = canCreate && !isLocked

  const handleSubmitCashHandover = async (e) => {
    e.preventDefault()
    if (!canSubmitCash) return

    const cashValue = Number(actualCash)
    if (!Number.isFinite(cashValue) || cashValue < 0) {
      setBanner({
        tone: 'error',
        message: 'Enter a valid non-negative Actual Cash Handed Over amount.',
      })
      return
    }
    if (hasCashMismatch && discrepancyReason.trim().length < 5) {
      setBanner({
        tone: 'error',
        message: 'Please enter a Difference Explanation (minimum 5 characters).',
      })
      return
    }

    setSubmittingForm(true)
    setBanner(null)
    try {
      const res = await saveOrSubmitSettlement({
        businessDate,
        action: 'submit',
        actualCashHandedOver: cashValue,
        discrepancyReason: hasCashMismatch ? discrepancyReason.trim() : '',
      })
      setBanner({
        tone: 'info',
        message: res?.message || 'Cash handover submitted.',
      })
      loadCollectorPreview()
    } catch (err) {
      setBanner({
        tone: 'error',
        message: extractApiError(err, 'Failed to submit cash handover.'),
      })
    } finally {
      setSubmittingForm(false)
    }
  }

  const handleConfirmReceived = async (settlement) => {
    setConfirmingId(settlement.id)
    setBanner(null)
    try {
      const res = await reviewSettlement(settlement.id, {
        status: 'Approved',
        reviewNotes: 'Cash handover confirmed received.',
      })
      setBanner({
        tone: 'info',
        message: res?.message || 'Cash handover confirmed received.',
      })
      loadManagerHandovers()
    } catch (err) {
      setBanner({
        tone: 'error',
        message: extractApiError(err, 'Failed to confirm cash handover.'),
      })
    } finally {
      setConfirmingId(null)
    }
  }

  const handleSubmitDiscrepancy = async (e) => {
    e.preventDefault()
    if (!discrepancyTarget) return
    if (discrepancyNote.trim().length < 5) {
      setDiscrepancyModalError('Enter a reason (minimum 5 characters).')
      return
    }
    setDiscrepancySaving(true)
    setDiscrepancyModalError('')
    try {
      const res = await reviewSettlement(discrepancyTarget.id, {
        status: 'Reconciliation Required',
        reviewNotes: discrepancyNote.trim(),
      })
      setDiscrepancyTarget(null)
      setBanner({
        tone: 'info',
        message: res?.message || 'Marked as discrepancy for collector review.',
      })
      loadManagerHandovers()
    } catch (err) {
      setDiscrepancyModalError(extractApiError(err, 'Failed to mark discrepancy.'))
    } finally {
      setDiscrepancySaving(false)
    }
  }

  const handleOpenDetail = async (settlementId) => {
    setLoadingDetail(true)
    setDetailModalData({ loading: true })
    try {
      const res = await getSettlementDetails(settlementId)
      setDetailModalData(res)
    } catch (err) {
      setDetailModalData(null)
      setBanner({
        tone: 'error',
        message: extractApiError(err, 'Failed to load settlement history.'),
      })
    } finally {
      setLoadingDetail(false)
    }
  }

  const handleSubmitAdjustment = async (e) => {
    e.preventDefault()
    if (!adjustTarget) return
    setAdjustSaving(true)
    setAdjustError('')
    try {
      const res = await adjustApprovedSettlement(adjustTarget.id, {
        actualCashHandedOver: Number(adjustCash || 0),
        adjustmentReason: adjustReason.trim(),
      })
      setAdjustTarget(null)
      setBanner({
        tone: 'info',
        message: res?.message || 'Authorized settlement adjustment recorded.',
      })
      loadManagerHandovers()
    } catch (err) {
      setAdjustError(extractApiError(err, 'Failed to save adjustment.'))
    } finally {
      setAdjustSaving(false)
    }
  }

  // ---------- Collector View: Minimal Cash Handover ----------
  if (!isAdminOrManager) {
    const byCat = preview?.expected?.byCategory || {}
    const summaryItems = [
      { label: 'Expected Cash', value: byCat.Cash || 0 },
      { label: 'UPI Collections', value: byCat.UPI || 0 },
      { label: 'Bank Collections', value: byCat.Bank || 0 },
      { label: 'Other Digital Collections', value: byCat.Other || 0 },
    ]
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <StatusBanner tone={banner?.tone} message={banner?.message} />

        <div className="flex flex-col gap-3 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="collector-settlement-date"
              className="text-xs font-medium text-[#111111]"
            >
              Settlement Date
            </label>
            <input
              id="collector-settlement-date"
              type="date"
              max={todayYmd}
              value={businessDate}
              onChange={(e) => setBusinessDate(e.target.value)}
              className={APP_UI.filterDate}
            />
          </div>

          {existingSettlement ? (
            <span
              className={`inline-flex w-fit rounded-md px-2.5 py-1 text-xs font-medium ${getSettlementBadgeClass(
                existingSettlement.status
              )}`}
            >
              {existingSettlement.status === 'Approved'
                ? 'Confirmed Received'
                : existingSettlement.status === 'Reconciliation Required'
                  ? 'Discrepancy Marked'
                  : existingSettlement.status}
            </span>
          ) : null}
        </div>

        {loadingPreview ? (
          <AppLoadingState message="Loading collection summary..." />
        ) : previewError ? (
          <AppErrorState message={previewError} onRetry={() => loadCollectorPreview()} />
        ) : preview?.expected ? (
          <>
            <section className="rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-[#111111]">
                Collection Summary ({formatLoanDate(businessDate)})
              </h2>

              <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {summaryItems.map((item) => (
                  <div
                    key={item.label}
                    className="flex h-full min-w-0 flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-4"
                  >
                    <dt className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
                      {item.label}
                    </dt>
                    <dd className="mt-2.5 text-xl font-semibold tracking-tight tabular-nums text-[#111111]">
                      {INR_FORMATTER.format(item.value)}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-5">
              <form onSubmit={handleSubmitCashHandover} className="flex flex-col gap-5">
                {existingSettlement?.reviewNotes &&
                (existingSettlement.status === 'Reconciliation Required' ||
                  existingSettlement.status === 'Rejected') ? (
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3 text-xs text-[#111111]">
                    <strong>Reviewer Note:</strong> {existingSettlement.reviewNotes}
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label
                      htmlFor="actual-cash-handover"
                      className="mb-1.5 block text-xs font-medium text-[#111111]"
                    >
                      Actual Cash Handed Over (₹)
                    </label>
                    <input
                      id="actual-cash-handover"
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      disabled={!canSubmitCash || submittingForm}
                      value={actualCash}
                      onChange={(e) => setActualCash(e.target.value)}
                      className="h-11 w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-base font-semibold tabular-nums text-[#111111] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB]"
                    />
                  </div>

                  <div>
                    <p className="mb-1.5 block text-xs font-medium text-[#111111]">
                      Cash Difference
                    </p>
                    <div className="flex h-11 w-full items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-3.5">
                      <span className="text-xs text-[#6B7280]">
                        {hasCashMismatch ? 'Mismatch' : 'Balanced'}
                      </span>
                      <span className="text-base font-semibold tabular-nums text-[#111111]">
                        {formatSignedDifference(cashDifference)}
                      </span>
                    </div>
                  </div>
                </div>

                {hasCashMismatch ? (
                  <div>
                    <label
                      htmlFor="cash-difference-explanation"
                      className="mb-1.5 block text-xs font-medium text-[#111111]"
                    >
                      Difference Explanation *
                    </label>
                    <textarea
                      id="cash-difference-explanation"
                      rows={2}
                      required
                      minLength={5}
                      maxLength={500}
                      disabled={!canSubmitCash || submittingForm}
                      value={discrepancyReason}
                      onChange={(e) => setDiscrepancyReason(e.target.value)}
                      placeholder="Explain why physical cash differs from expected cash..."
                      className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3.5 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB]"
                    />
                  </div>
                ) : null}

                {canSubmitCash ? (
                  <div className="flex justify-end border-t border-[#E5E7EB] pt-4">
                    <button
                      type="submit"
                      disabled={submittingForm}
                      className={`${APP_UI.btnPrimary} w-full sm:w-auto`}
                    >
                      {submittingForm ? 'Submitting...' : 'Submit Cash Handover'}
                    </button>
                  </div>
                ) : existingSettlement ? (
                  <p className="text-xs text-[#6B7280]">
                    {existingSettlement.status === 'Approved'
                      ? 'Cash handover has been confirmed received.'
                      : 'Cash handover has been submitted and is awaiting confirmation.'}
                  </p>
                ) : null}
              </form>
            </section>
          </>
        ) : null}
      </div>
    )
  }

  // ---------- Manager / Admin View: Simple Pending Handovers List ----------
  return (
    <div className="flex flex-col gap-5">
      <StatusBanner tone={banner?.tone} message={banner?.message} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4">
        <div className={APP_UI.tabList}>
          <button
            type="button"
            onClick={() => setManagerView('pending')}
            className={managerView === 'pending' ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive}
          >
            Pending Handovers
          </button>
          <button
            type="button"
            onClick={() => setManagerView('history')}
            className={managerView === 'history' ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive}
          >
            Settlement History
          </button>
        </div>

        <select
          aria-label="Filter handovers by collector"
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
      </div>

      <section className={APP_UI.sectionCard}>
        <div className={APP_UI.sectionCardHeader}>
          <h2 className="text-sm font-semibold text-[#111111]">
            {managerView === 'pending' ? 'Pending Cash Handovers' : 'Settlement History'} (
            {handovers.length})
          </h2>
        </div>

        {loadingHandovers ? (
          <AppLoadingState message="Loading cash handovers..." />
        ) : handoversError ? (
          <AppErrorState message={handoversError} onRetry={() => loadManagerHandovers()} />
        ) : handovers.length === 0 ? (
          <AppEmptyState
            message={
              managerView === 'pending'
                ? 'No pending cash handovers awaiting confirmation.'
                : 'No settlement records found.'
            }
          />
        ) : (
          <>
            <div className={APP_UI.mobileCardList}>
              {handovers.map((s) => {
                const isPending = s.status === 'Submitted' || s.status === 'Under Review'
                return (
                  <div key={s.id} className={APP_UI.mobileCardItem}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#111111]">{s.collectorName}</p>
                        <p className="text-xs text-[#6B7280]">{formatLoanDate(s.businessDate)}</p>
                      </div>
                      <span
                        className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium ${getSettlementBadgeClass(s.status)}`}
                      >
                        {s.status === 'Approved' ? 'Confirmed Received' : s.status}
                      </span>
                    </div>

                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <dt className="text-[11px] text-[#6B7280]">Expected Cash</dt>
                        <dd className="font-semibold tabular-nums text-[#111111]">
                          {INR_FORMATTER.format(s.expectedCashAmount)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[#6B7280]">Handed Over</dt>
                        <dd className="font-semibold tabular-nums text-[#111111]">
                          {INR_FORMATTER.format(s.actualCashHandedOver)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[#6B7280]">Difference</dt>
                        <dd className="font-semibold tabular-nums text-[#111111]">
                          {formatSignedDifference(s.cashDiscrepancy)}
                        </dd>
                      </div>
                    </dl>

                    {s.discrepancyReason ? (
                      <p className="rounded-lg border border-[#E5E7EB] p-2.5 text-xs text-[#374151]">
                        {s.discrepancyReason}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap justify-end gap-2">
                      {canReview && isPending ? (
                        <>
                          <button
                            type="button"
                            disabled={confirmingId === s.id}
                            onClick={() => handleConfirmReceived(s)}
                            className={APP_UI.rowBtnPrimary}
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            {confirmingId === s.id ? 'Confirming...' : 'Confirm Received'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDiscrepancyTarget(s)
                              setDiscrepancyNote('')
                              setDiscrepancyModalError('')
                            }}
                            className={APP_UI.rowBtn}
                          >
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            Mark Discrepancy
                          </button>
                        </>
                      ) : null}
                      {managerView === 'history' ? (
                        <button
                          type="button"
                          onClick={() => handleOpenDetail(s.id)}
                          className={APP_UI.rowBtn}
                        >
                          <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                          Audit
                        </button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[820px] border-collapse text-left">
                <thead>
                  <tr className={APP_UI.tableHeadRow}>
                    <th className={APP_UI.tableHeadCell}>Collector Name</th>
                    <th className={APP_UI.tableHeadCell}>Date</th>
                    <th className={APP_UI.tableHeadCellRight}>Expected Cash</th>
                    <th className={APP_UI.tableHeadCellRight}>Actual Cash Handed Over</th>
                    <th className={APP_UI.tableHeadCellRight}>Difference</th>
                    <th className={APP_UI.tableHeadCell}>Explanation</th>
                    {managerView === 'history' ? (
                      <th className={APP_UI.tableHeadCell}>Status</th>
                    ) : null}
                    <th className={APP_UI.tableHeadCellRight}>Actions</th>
                  </tr>
                </thead>
                <tbody className={APP_UI.tableBody}>
                  {handovers.map((s) => {
                    const isPending = s.status === 'Submitted' || s.status === 'Under Review'
                    return (
                      <tr key={s.id} className={APP_UI.tableBodyRow}>
                        <td className={APP_UI.tableCellStrong}>{s.collectorName}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-[#4B5563]">
                          {formatLoanDate(s.businessDate)}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {INR_FORMATTER.format(s.expectedCashAmount)}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {INR_FORMATTER.format(s.actualCashHandedOver)}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {formatSignedDifference(s.cashDiscrepancy)}
                        </td>
                        <td
                          className="max-w-[220px] truncate px-4 py-3 text-xs text-[#4B5563]"
                          title={s.discrepancyReason}
                        >
                          {s.discrepancyReason || '—'}
                        </td>
                        {managerView === 'history' ? (
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium ${getSettlementBadgeClass(s.status)}`}
                            >
                              {s.status === 'Approved' ? 'Confirmed Received' : s.status}
                            </span>
                          </td>
                        ) : null}
                        <td className={APP_UI.tableCellActions}>
                          <div className={APP_UI.tableActionsWrap}>
                            {canReview && isPending ? (
                              <>
                                <button
                                  type="button"
                                  disabled={confirmingId === s.id}
                                  onClick={() => handleConfirmReceived(s)}
                                  className={APP_UI.rowBtnPrimary}
                                >
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                  {confirmingId === s.id ? 'Confirming...' : 'Confirm Received'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDiscrepancyTarget(s)
                                    setDiscrepancyNote('')
                                    setDiscrepancyModalError('')
                                  }}
                                  className={APP_UI.rowBtn}
                                >
                                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                  Mark Discrepancy
                                </button>
                              </>
                            ) : null}
                            {managerView === 'history' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenDetail(s.id)}
                                  className={APP_UI.rowBtn}
                                >
                                  <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                                  Audit
                                </button>
                                {canReview && s.status === 'Approved' ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAdjustTarget(s)
                                      setAdjustCash(String(s.actualCashHandedOver))
                                      setAdjustReason('')
                                      setAdjustError('')
                                    }}
                                    className={APP_UI.rowBtn}
                                  >
                                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                                    Adjust
                                  </button>
                                ) : null}
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <ModalShell
        isOpen={Boolean(discrepancyTarget)}
        title={`Mark Discrepancy · ${discrepancyTarget?.collectorName || ''}`}
        size="sm"
        disabled={discrepancySaving}
        onClose={() => setDiscrepancyTarget(null)}
      >
        <form onSubmit={handleSubmitDiscrepancy} className={APP_UI.modalFormCompact}>
          <StatusBanner tone="error" message={discrepancyModalError} />
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#111111]">
              Discrepancy Note *
            </label>
            <textarea
              rows={3}
              required
              minLength={5}
              maxLength={500}
              value={discrepancyNote}
              onChange={(e) => setDiscrepancyNote(e.target.value)}
              placeholder="Explain cash shortage or recount requirement..."
              className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
            <button
              type="button"
              disabled={discrepancySaving}
              onClick={() => setDiscrepancyTarget(null)}
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={discrepancySaving}
              className={APP_UI.btnPrimary}
            >
              {discrepancySaving ? 'Saving...' : 'Mark Discrepancy'}
            </button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        isOpen={Boolean(detailModalData)}
        title="Settlement Audit History"
        size="lg"
        onClose={() => setDetailModalData(null)}
      >
        {loadingDetail || detailModalData?.loading ? (
          <div className="p-6">
            <AppLoadingState message="Loading audit history..." />
          </div>
        ) : detailModalData?.settlement ? (
          <div className="flex flex-col gap-4 p-6">
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E5E7EB] bg-white p-4 text-xs sm:grid-cols-4">
              <div>
                <p className="text-[#6B7280]">Collector</p>
                <p className="mt-0.5 font-semibold text-[#111111]">
                  {detailModalData.settlement.collectorName}
                </p>
              </div>
              <div>
                <p className="text-[#6B7280]">Date</p>
                <p className="mt-0.5 font-semibold text-[#111111]">
                  {formatLoanDate(detailModalData.settlement.businessDate)}
                </p>
              </div>
              <div>
                <p className="text-[#6B7280]">Expected / Handed Cash</p>
                <p className="mt-0.5 font-semibold tabular-nums text-[#111111]">
                  {INR_FORMATTER.format(detailModalData.settlement.expectedCashAmount)} /{' '}
                  {INR_FORMATTER.format(detailModalData.settlement.actualCashHandedOver)}
                </p>
              </div>
              <div>
                <p className="text-[#6B7280]">Cash Difference</p>
                <p className="mt-0.5 font-semibold tabular-nums text-[#111111]">
                  {formatSignedDifference(detailModalData.settlement.cashDiscrepancy)}
                </p>
              </div>
            </div>

            <div className="max-h-60 divide-y divide-[#E5E7EB] overflow-y-auto rounded-lg border border-[#E5E7EB]">
              {(detailModalData.auditLogs || []).map((log) => (
                <div key={log.id} className="p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#111111]">{log.action}</span>
                    <span className="text-[11px] text-[#6B7280]">
                      {log.actorName || log.actorRole}
                    </span>
                  </div>
                  <p className="mt-1 text-[#4B5563]">{log.summary}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </ModalShell>

      <ModalShell
        isOpen={Boolean(adjustTarget)}
        title="Authorized Settlement Adjustment"
        size="sm"
        disabled={adjustSaving}
        onClose={() => setAdjustTarget(null)}
      >
        <form onSubmit={handleSubmitAdjustment} className={APP_UI.modalFormCompact}>
          <StatusBanner tone="error" message={adjustError} />
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#111111]">
              Adjusted Cash Handed Over (₹) *
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              required
              value={adjustCash}
              onChange={(e) => setAdjustCash(e.target.value)}
              className={APP_UI.filterControl + ' sm:w-full'}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#111111]">
              Adjustment Reason *
            </label>
            <textarea
              rows={3}
              required
              minLength={10}
              maxLength={500}
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
            <button
              type="button"
              disabled={adjustSaving}
              onClick={() => setAdjustTarget(null)}
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={adjustSaving}
              className={APP_UI.btnPrimary}
            >
              {adjustSaving ? 'Saving...' : 'Save Adjustment'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  )
}
