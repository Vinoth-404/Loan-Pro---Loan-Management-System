import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  UserX,
  XCircle,
} from 'lucide-react'
import DeletionRequestDetailModal from '../../components/superAdmin/DeletionRequestDetailModal'
import SuperAdminLayout from '../../components/superAdmin/SuperAdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../../components/ui/DataStates'
import ModalShell from '../../components/ui/ModalShell'
import StatusBanner from '../../components/ui/StatusBanner'
import { APP_UI } from '../../components/ui/layoutTokens'
import { extractSuperAdminApiError } from '../../services/superAdminApi'
import {
  approveSuperAdminDeletionRequest,
  fetchSuperAdminDeletionRequestDetail,
  listSuperAdminDeletionRequests,
  rejectSuperAdminDeletionRequest,
} from '../../services/superAdminService'

function formatDateTime(value) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function StatusBadge({ status }) {
  const isDark = status === 'Pending' || status === 'Approved'
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
        isDark
          ? 'border-[#111111] bg-[#111111] text-white'
          : 'border-[#D1D5DB] bg-[#F3F4F6] text-[#111111]'
      }`}
    >
      {status}
    </span>
  )
}

function ApproveDeletionModal({
  requestId,
  onApproved,
  onClose,
}) {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [request, setRequest] = useState(null)
  const [eligibleAdmins, setEligibleAdmins] = useState([])
  const [replacementAdminId, setReplacementAdminId] = useState('')
  const [reviewReason, setReviewReason] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const loadDetail = useCallback(async (signal) => {
    setLoading(true)
    setLoadError('')
    try {
      const res = await fetchSuperAdminDeletionRequestDetail(requestId, signal)
      setRequest(res.request || null)
      const candidates = res.eligibleReplacementAdmins || []
      setEligibleAdmins(candidates)
      if (candidates.length === 1) {
        setReplacementAdminId(String(candidates[0].id))
      } else {
        setReplacementAdminId('')
      }
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
      setLoadError(
        extractSuperAdminApiError(
          err,
          'Unable to load deletion request approval details.'
        )
      )
    } finally {
      setLoading(false)
    }
  }, [requestId])

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadDetail(controller.signal))
    return () => controller.abort()
  }, [loadDetail])

  const requiresTransfer = Boolean(request?.isPrimaryAdmin)
  const missingReplacementPool = requiresTransfer && eligibleAdmins.length === 0
  const canSubmit =
    !loading &&
    !loadError &&
    request?.status === 'Pending' &&
    !missingReplacementPool &&
    (!requiresTransfer || Boolean(replacementAdminId))

  const handleConfirm = async (event) => {
    event.preventDefault()
    if (!canSubmit || isSubmitting) return

    setSubmitError('')
    if (requiresTransfer && !replacementAdminId) {
      setSubmitError(
        'Select a replacement Active Admin from the same company before approving.'
      )
      return
    }

    setIsSubmitting(true)
    try {
      const res = await approveSuperAdminDeletionRequest(requestId, {
        replacementAdminId: requiresTransfer
          ? Number(replacementAdminId)
          : undefined,
        reviewReason: reviewReason.trim() || undefined,
      })
      await onApproved(res.message)
      onClose()
    } catch (err) {
      setSubmitError(
        extractSuperAdminApiError(
          err,
          'Unable to approve account deletion request.'
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <ModalShell
      isOpen
      title="Approve Admin Account Deletion"
      subtitle={`Request #${requestId}`}
      size="md"
      disabled={isSubmitting}
      onClose={onClose}
    >
      <div className={APP_UI.modalFormCompact}>
        {loading ? (
          <AppLoadingState message="Verifying Admin ownership and company status..." />
        ) : loadError ? (
          <AppErrorState message={loadError} onRetry={() => loadDetail()} />
        ) : request ? (
          <form onSubmit={handleConfirm} className="flex flex-col gap-4">
            {submitError ? (
              <StatusBanner
                tone="error"
                title="Approval blocked"
                message={submitError}
              />
            ) : null}

            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4 text-xs">
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <dt className="text-[#6B7280]">Requesting Admin</dt>
                  <dd className="mt-0.5 font-semibold text-[#111111]">
                    {request.requestedAdmin?.fullName} (@
                    {request.requestedAdmin?.username})
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6B7280]">Company Name</dt>
                  <dd className="mt-0.5 font-semibold text-[#111111]">
                    {request.company?.companyName}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6B7280]">Registered Mobile</dt>
                  <dd className="mt-0.5 font-mono text-[#111111]">
                    {request.requestedAdmin?.mobileNumber || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6B7280]">Primary Admin Status</dt>
                  <dd className="mt-0.5 font-medium text-[#111111]">
                    {request.isPrimaryAdmin
                      ? 'Primary Admin (Transfer Required)'
                      : 'Secondary Admin'}
                  </dd>
                </div>
              </dl>
            </div>

            {requiresTransfer ? (
              missingReplacementPool ? (
                <StatusBanner
                  tone="error"
                  title="Replacement Primary Admin Required"
                  message={`"${request.requestedAdmin?.fullName}" is the Primary Admin of "${request.company?.companyName}". No other Active Admin exists in this company. Approval is blocked until the company appoints another eligible Active Admin.`}
                />
              ) : (
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="sa-replacement-admin"
                    className={APP_UI.modalLabel}
                  >
                    Transfer Primary Admin Ownership To{' '}
                    <span className="text-[#6B7280]">*</span>
                  </label>
                  <select
                    id="sa-replacement-admin"
                    value={replacementAdminId}
                    onChange={(e) => setReplacementAdminId(e.target.value)}
                    required
                    disabled={isSubmitting}
                    className={APP_UI.modalInput}
                  >
                    <option value="">Select an Active Admin in {request.company?.companyName}...</option>
                    {eligibleAdmins.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.fullName} (@{candidate.username}) —{' '}
                        {candidate.mobileNumber}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-[#6B7280]">
                    Ownership transfer and account deactivation execute together
                    atomically.
                  </p>
                </div>
              )
            ) : (
              <p className="text-xs leading-relaxed text-[#4B5563]">
                Approving this request will immediately deactivate only{' '}
                <span className="font-medium text-[#111111]">
                  @{request.requestedAdmin?.username}
                </span>
                , revoke active sessions, and preserve all company business
                records.
              </p>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="sa-approve-note" className={APP_UI.modalLabel}>
                Approval Note (optional)
              </label>
              <textarea
                id="sa-approve-note"
                rows={2}
                maxLength={500}
                value={reviewReason}
                onChange={(e) => setReviewReason(e.target.value)}
                disabled={isSubmitting || missingReplacementPool}
                placeholder="Optional internal review note..."
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB]"
              />
            </div>

            <div className={APP_UI.modalFooter}>
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className={APP_UI.btnSecondary}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmit || isSubmitting}
                className={APP_UI.btnPrimary}
              >
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    Approving...
                  </>
                ) : (
                  'Confirm Approval & Deactivate'
                )}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </ModalShell>
  )
}

function RejectDeletionModal({ request, onRejected, onClose }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    const trimmed = reason.trim().replace(/\s+/g, ' ')
    if (trimmed.length < 5 || trimmed.length > 500) {
      setError('Please enter a rejection reason between 5 and 500 characters.')
      return
    }

    setError('')
    setIsSubmitting(true)
    try {
      const res = await rejectSuperAdminDeletionRequest(request.id, {
        reason: trimmed,
      })
      await onRejected(res.message)
      onClose()
    } catch (err) {
      setError(
        extractSuperAdminApiError(
          err,
          'Unable to reject account deletion request.'
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <ModalShell
      isOpen
      title="Reject Account Deletion Request"
      subtitle={`Request #${request.id} • ${request.company?.companyName}`}
      size="sm"
      disabled={isSubmitting}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate className={APP_UI.modalFormCompact}>
        {error ? (
          <StatusBanner tone="error" title="Rejection failed" message={error} />
        ) : null}

        <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 text-xs text-[#4B5563]">
          Rejecting keeps{' '}
          <span className="font-semibold text-[#111111]">
            {request.requestedAdmin?.fullName} (@
            {request.requestedAdmin?.username})
          </span>{' '}
          active and shares your rejection reason with the requesting Admin.
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="sa-reject-reason" className={APP_UI.modalLabel}>
            Rejection Reason <span className="text-[#6B7280]">*</span>
          </label>
          <textarea
            id="sa-reject-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={isSubmitting}
            placeholder="Explain why this deletion request is rejected..."
            className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
          />
          <p className="text-[11px] text-[#6B7280]">
            Minimum 5 characters required.
          </p>
        </div>

        <div className={APP_UI.modalFooter}>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className={APP_UI.btnSecondary}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className={APP_UI.btnPrimary}
          >
            {isSubmitting ? (
              <>
                <Loader2
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
                Rejecting...
              </>
            ) : (
              'Reject Request'
            )}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}

export default function SuperAdminDeletionRequestsPage() {
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)

  const [requests, setRequests] = useState([])
  const [counts, setCounts] = useState({
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    cancelled: 0,
  })
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [bannerMessage, setBannerMessage] = useState('')

  const [detailRequestId, setDetailRequestId] = useState(null)
  const [detailState, setDetailState] = useState({
    loading: false,
    error: '',
    request: null,
    eligibleReplacementAdmins: [],
  })

  const [approveRequestId, setApproveRequestId] = useState(null)
  const [rejectTarget, setRejectTarget] = useState(null)

  const loadRequests = useCallback(
    async (signal) => {
      setLoading(true)
      setError('')
      try {
        const res = await listSuperAdminDeletionRequests(
          { search, status: statusFilter, page, limit: 15 },
          signal
        )
        setRequests(res.items || [])
        setCounts(
          res.counts || {
            total: 0,
            pending: 0,
            approved: 0,
            rejected: 0,
            cancelled: 0,
          }
        )
        setPagination(
          res.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 }
        )
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
        setError(
          extractSuperAdminApiError(
            err,
            'Unable to load Admin account deletion requests.'
          )
        )
      } finally {
        setLoading(false)
      }
    },
    [search, statusFilter, page]
  )

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadRequests(controller.signal))
    return () => controller.abort()
  }, [loadRequests])

  const openDetails = async (requestId) => {
    setDetailRequestId(requestId)
    setDetailState({
      loading: true,
      error: '',
      request: null,
      eligibleReplacementAdmins: [],
    })
    try {
      const res = await fetchSuperAdminDeletionRequestDetail(requestId)
      setDetailState({
        loading: false,
        error: '',
        request: res.request,
        eligibleReplacementAdmins: res.eligibleReplacementAdmins || [],
      })
    } catch (err) {
      setDetailState({
        loading: false,
        error: extractSuperAdminApiError(
          err,
          'Unable to load request details.'
        ),
        request: null,
        eligibleReplacementAdmins: [],
      })
    }
  }

  const handleActionSuccess = async (message) => {
    setBannerMessage(message || 'Request updated.')
    await loadRequests()
  }

  const handleSearchSubmit = (event) => {
    event.preventDefault()
    setPage(1)
    setSearch(searchInput.trim())
  }

  const handleResetFilters = () => {
    setSearchInput('')
    setSearch('')
    setStatusFilter('all')
    setPage(1)
  }

  return (
    <SuperAdminLayout title="Account Deletion Requests">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <p className="text-xs text-[#6B7280]">
            Review Company Admin account deactivation requests and enforce
            Primary Admin ownership transfer before approval.
          </p>
          <button
            type="button"
            onClick={() => loadRequests()}
            disabled={loading}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 min-[400px]:grid-cols-2 sm:grid-cols-4">
          <article className={APP_UI.metricCard}>
            <p className="text-xs font-medium text-[#6B7280]">Pending</p>
            <p className="mt-2 text-xl font-semibold tabular-nums text-[#111111] sm:text-2xl">
              {counts.pending}
            </p>
          </article>
          <article className={APP_UI.metricCard}>
            <p className="text-xs font-medium text-[#6B7280]">Approved</p>
            <p className="mt-2 text-xl font-semibold tabular-nums text-[#111111] sm:text-2xl">
              {counts.approved}
            </p>
          </article>
          <article className={APP_UI.metricCard}>
            <p className="text-xs font-medium text-[#6B7280]">Rejected</p>
            <p className="mt-2 text-xl font-semibold tabular-nums text-[#111111] sm:text-2xl">
              {counts.rejected}
            </p>
          </article>
          <article className={APP_UI.metricCard}>
            <p className="text-xs font-medium text-[#6B7280]">Cancelled</p>
            <p className="mt-2 text-xl font-semibold tabular-nums text-[#111111] sm:text-2xl">
              {counts.cancelled}
            </p>
          </article>
        </div>

        {bannerMessage ? (
          <StatusBanner tone="info" title="Updated" message={bannerMessage} />
        ) : null}

        <section className={APP_UI.sectionCard}>
          <div className="border-b border-[#E5E7EB] p-4">
            <form onSubmit={handleSearchSubmit} className={APP_UI.filterBar}>
              <div className="relative w-full sm:min-w-[220px] sm:flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search Admin name, username, mobile, email, or company..."
                  className={APP_UI.filterSearch}
                />
              </div>

              <div className={APP_UI.filterGroup}>
                <select
                  aria-label="Filter by request status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value)
                    setPage(1)
                  }}
                  className={APP_UI.filterSelectAuto}
                >
                  <option value="all">All Statuses</option>
                  <option value="Pending">Pending</option>
                  <option value="Approved">Approved</option>
                  <option value="Rejected">Rejected</option>
                  <option value="Cancelled">Cancelled</option>
                </select>

                <button type="submit" className={APP_UI.btnPrimary}>
                  Search
                </button>

                {search || statusFilter !== 'all' ? (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className={APP_UI.filterReset}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset
                  </button>
                ) : null}
              </div>
            </form>
          </div>

          {loading && requests.length === 0 ? (
            <AppLoadingState message="Loading account deletion requests..." />
          ) : error && requests.length === 0 ? (
            <AppErrorState message={error} onRetry={() => loadRequests()} />
          ) : requests.length === 0 ? (
            <AppEmptyState
              icon={UserX}
              message="No Admin account deletion requests match the current filters."
            />
          ) : (
            <>
              <div className={APP_UI.mobileCardList}>
                {requests.map((item) => {
                  const isPending = item.status === 'Pending'
                  return (
                    <div key={item.id} className={APP_UI.mobileCardItem}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold text-[#111111]">
                            {item.requestedAdmin?.fullName || '-'}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
                            @{item.requestedAdmin?.username || '-'}
                            {item.isPrimaryAdmin ? ' • Primary' : ''}
                          </p>
                        </div>
                        <StatusBadge status={item.status} />
                      </div>

                      <dl className="grid grid-cols-1 gap-2 text-xs min-[420px]:grid-cols-2">
                        <div>
                          <dt className="text-[11px] text-[#6B7280]">Company</dt>
                          <dd className="mt-0.5 break-words font-medium text-[#111111]">
                            {item.company?.companyName || '-'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#6B7280]">Mobile</dt>
                          <dd className="mt-0.5 font-mono text-[#111111]">
                            {item.requestedAdmin?.mobileNumber || '-'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#6B7280]">Email</dt>
                          <dd className="mt-0.5 break-all text-[#111111]">
                            {item.requestedAdmin?.email || 'No email'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#6B7280]">
                            Requested Date
                          </dt>
                          <dd className="mt-0.5 text-[#111111]">
                            {formatDateTime(item.requestedAt)}
                          </dd>
                        </div>
                        <div className="min-[420px]:col-span-2">
                          <dt className="text-[11px] text-[#6B7280]">Reason</dt>
                          <dd className="mt-0.5 break-words text-[#4B5563]">
                            {item.requestReason}
                          </dd>
                        </div>
                      </dl>

                      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F3F4F6] pt-2.5">
                        <button
                          type="button"
                          onClick={() => openDetails(item.id)}
                          className={APP_UI.rowBtn}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          View Details
                        </button>
                        {isPending ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setApproveRequestId(item.id)}
                              className={APP_UI.rowBtnPrimary}
                            >
                              <CheckCircle2
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => setRejectTarget(item)}
                              className={APP_UI.rowBtn}
                            >
                              <XCircle
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Reject
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[960px] table-fixed border-collapse text-left">
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>Requesting Admin</th>
                      <th className={APP_UI.tableHeadCell}>Contact</th>
                      <th className={APP_UI.tableHeadCell}>Company</th>
                      <th className={APP_UI.tableHeadCell}>Reason</th>
                      <th className={APP_UI.tableHeadCell}>Requested Date</th>
                      <th className={`${APP_UI.tableHeadCell} w-28`}>Status</th>
                      <th className={`${APP_UI.tableHeadCellRight} w-64`}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {requests.map((item) => {
                      const isPending = item.status === 'Pending'
                      return (
                        <tr key={item.id} className={APP_UI.tableBodyRow}>
                          <td className="px-4 py-3">
                            <p className="truncate font-medium text-[#111111]">
                              {item.requestedAdmin?.fullName || '-'}
                            </p>
                            <p className="truncate font-mono text-[11px] text-[#6B7280]">
                              @{item.requestedAdmin?.username || '-'}
                              {item.isPrimaryAdmin ? ' • Primary' : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="truncate font-mono text-[#111111]">
                              {item.requestedAdmin?.mobileNumber || '-'}
                            </p>
                            <p className="truncate text-[11px] text-[#6B7280]">
                              {item.requestedAdmin?.email || 'No email'}
                            </p>
                          </td>
                          <td className={APP_UI.tableCellStrong}>
                            {item.company?.companyName || '-'}
                          </td>
                          <td className={APP_UI.tableCell} title={item.requestReason}>
                            {item.requestReason}
                          </td>
                          <td className={APP_UI.tableCell}>
                            {formatDateTime(item.requestedAt)}
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge status={item.status} />
                          </td>
                          <td className={APP_UI.tableCellActions}>
                            <div className={APP_UI.tableActionsWrap}>
                              <button
                                type="button"
                                onClick={() => openDetails(item.id)}
                                className={APP_UI.rowBtn}
                              >
                                <Eye
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                View Details
                              </button>
                              {isPending ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setApproveRequestId(item.id)}
                                    className={APP_UI.rowBtnPrimary}
                                  >
                                    <CheckCircle2
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRejectTarget(item)}
                                    className={APP_UI.rowBtn}
                                  >
                                    <XCircle
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    Reject
                                  </button>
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

              <div className={APP_UI.paginationBar}>
                <span>
                  Showing page {pagination.page} of {pagination.totalPages} (
                  {pagination.total} requests)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pagination.page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className={APP_UI.rowBtn}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={
                      pagination.page >= pagination.totalPages || loading
                    }
                    onClick={() =>
                      setPage((p) => Math.min(pagination.totalPages, p + 1))
                    }
                    className={APP_UI.rowBtn}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      <DeletionRequestDetailModal
        isOpen={Boolean(detailRequestId)}
        request={detailState.request}
        eligibleReplacementAdmins={detailState.eligibleReplacementAdmins}
        loading={detailState.loading}
        error={detailState.error}
        onRetry={() => openDetails(detailRequestId)}
        onClose={() => setDetailRequestId(null)}
      />

      {approveRequestId ? (
        <ApproveDeletionModal
          key={approveRequestId}
          requestId={approveRequestId}
          onApproved={handleActionSuccess}
          onClose={() => setApproveRequestId(null)}
        />
      ) : null}

      {rejectTarget ? (
        <RejectDeletionModal
          key={rejectTarget.id}
          request={rejectTarget}
          onRejected={handleActionSuccess}
          onClose={() => setRejectTarget(null)}
        />
      ) : null}
    </SuperAdminLayout>
  )
}
