import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react'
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
  approveSuperAdminClosureRequest,
  fetchSuperAdminClosureRequestDetails,
  fetchSuperAdminClosureRequests,
  rejectSuperAdminClosureRequest,
} from '../../services/superAdminService'

const STATUS_TABS = [
  { key: 'Pending', label: 'Pending' },
  { key: 'Approved', label: 'Approved' },
  { key: 'Rejected', label: 'Rejected' },
  { key: 'Cancelled', label: 'Cancelled' },
  { key: 'all', label: 'All' },
]

const REQUEST_STATUS_STYLES = {
  Pending: 'border-[#B45309] bg-[#FEF3C7] text-[#92400E]',
  Approved: 'border-[#111111] bg-[#111111] text-white',
  Rejected: 'border-[#991B1B] bg-[#FEE2E2] text-[#991B1B]',
  Cancelled: 'border-[#D1D5DB] bg-[#F3F4F6] text-[#4B5563]',
}

function ClosureRequestStatusBadge({ status }) {
  const style =
    REQUEST_STATUS_STYLES[status] || REQUEST_STATUS_STYLES.Pending
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${style}`}
    >
      {status}
    </span>
  )
}

function formatDate(value) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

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

function formatCurrency(value) {
  const num = Number(value || 0)
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function ClosureDetailModal({ requestId, onClose, onOpenApprove, onOpenReject }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [detail, setDetail] = useState(null)

  const loadDetail = useCallback(
    async (signal) => {
      setLoading(true)
      setError('')
      try {
        const res = await fetchSuperAdminClosureRequestDetails(requestId, signal)
        setDetail(res)
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
          return
        }
        setError(
          extractSuperAdminApiError(
            err,
            'Unable to load company closure request details.'
          )
        )
      } finally {
        setLoading(false)
      }
    },
    [requestId]
  )

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadDetail(controller.signal))
    return () => controller.abort()
  }, [loadDetail])

  const request = detail?.request || null
  const summary = detail?.summary || null
  const warnings = detail?.warnings || []
  const auditLogs = detail?.auditLogs || []

  return (
    <ModalShell
      isOpen
      title="Company Closure Request Details"
      subtitle={
        request
          ? `Request #${request.id} • ${request.company?.companyName || ''}`
          : `Request #${requestId}`
      }
      size="lg"
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 p-6">
        {loading ? (
          <AppLoadingState message="Loading closure request & operational summary..." />
        ) : error ? (
          <AppErrorState message={error} onRetry={() => loadDetail()} />
        ) : request ? (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <section className={APP_UI.detailSectionCard}>
                <div className={APP_UI.detailSectionHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Company & Primary Admin
                  </h3>
                  <ClosureRequestStatusBadge status={request.status} />
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-2.5 text-xs">
                  <div>
                    <dt className="text-[#6B7280]">Company Name</dt>
                    <dd className="mt-0.5 font-semibold text-[#111111]">
                      {request.company?.companyName || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Primary Admin</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {request.requestedAdmin?.fullName || '-'} (@
                      {request.requestedAdmin?.username || '-'})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Registered Mobile / Email</dt>
                    <dd className="mt-0.5 text-[#111111]">
                      {request.requestedAdmin?.mobileNumber || '-'} •{' '}
                      {request.requestedAdmin?.email ||
                        request.company?.email ||
                        'No email'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Company Status</dt>
                    <dd className="mt-0.5 text-[#111111]">
                      {request.company?.status || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Requested At</dt>
                    <dd className="mt-0.5 text-[#111111]">
                      {formatDateTime(request.requestedAt)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className={APP_UI.detailSectionCard}>
                <div className={APP_UI.detailSectionHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Operational Data Summary
                  </h3>
                  <span className="text-[11px] font-medium text-[#6B7280]">
                    {request.status === 'Pending' ? 'Live snapshot' : 'Recorded snapshot'}
                  </span>
                </div>
                {summary ? (
                  <dl className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <dt className="text-[#6B7280]">Active Users</dt>
                      <dd className="mt-0.5 font-semibold text-[#111111]">
                        {summary.activeUsers ?? 0} /{' '}
                        {summary.totalUsers ?? 0}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B7280]">Customers</dt>
                      <dd className="mt-0.5 font-semibold text-[#111111]">
                        {summary.customersCount ?? 0}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B7280]">Active / Pending Loans</dt>
                      <dd className="mt-0.5 font-semibold text-[#111111]">
                        {summary.activeLoansCount ?? 0} active •{' '}
                        {summary.pendingPipelineLoansCount ?? 0} pipeline
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B7280]">Unsettled Installments</dt>
                      <dd className="mt-0.5 font-semibold text-[#111111]">
                        {summary.unsettledInstallmentsCount ?? 0}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B7280]">Outstanding Principal</dt>
                      <dd className="mt-0.5 font-semibold text-[#111111]">
                        {formatCurrency(summary.outstandingLoanAmount)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B7280]">Ledger Balance</dt>
                      <dd className="mt-0.5 font-semibold text-[#111111]">
                        {formatCurrency(summary.financialAccountsBalance)}
                      </dd>
                    </div>
                  </dl>
                ) : null}
              </section>
            </div>

            {warnings.length > 0 ? (
              <div className="rounded-lg border border-[#F59E0B] bg-[#FFFBEB] p-3.5 text-xs text-[#92400E]">
                <div className="flex items-start gap-2">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold">
                      Review Operational Warnings Before Approval
                    </p>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {warnings.map((warning, idx) => (
                        <li key={warning?.code || idx}>
                          {typeof warning === 'string' ? warning : warning?.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ) : null}

            <section className={APP_UI.detailSectionCard}>
              <h3 className="text-sm font-semibold text-[#111111]">
                Submitted Reason & Review Decision
              </h3>
              <p className="mt-2 whitespace-pre-wrap text-xs text-[#111111]">
                {request.requestReason || '-'}
              </p>
              {request.approvalNote || request.rejectionReason ? (
                <div className="mt-3 border-t border-[#E5E7EB] pt-2.5 text-xs">
                  <p className="font-medium text-[#6B7280]">
                    {request.status === 'Rejected'
                      ? 'Rejection Reason'
                      : 'Approval Note'}
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap text-[#111111]">
                    {request.rejectionReason || request.approvalNote}
                  </p>
                </div>
              ) : null}
            </section>

            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <h3 className="text-sm font-semibold text-[#111111]">
                  Closure Audit History
                </h3>
              </div>
              {auditLogs.length === 0 ? (
                <div className="px-4 py-4 text-xs text-[#6B7280]">
                  No closure audit entries recorded yet.
                </div>
              ) : (
                <ul className="divide-y divide-[#E5E7EB] text-xs">
                  {auditLogs.map((log) => (
                    <li
                      key={log.id}
                      className="flex flex-wrap items-start justify-between gap-2 px-4 py-2.5"
                    >
                      <div>
                        <p className="font-medium text-[#111111]">
                          {log.summary}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#6B7280]">
                          {log.action} • {log.actorName || log.actorRole} (
                          {log.actorRole})
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] text-[#6B7280]">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {request.status === 'Pending' ? (
              <div className="flex flex-wrap justify-end gap-2 border-t border-[#E5E7EB] pt-3">
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onOpenReject(request)
                  }}
                  className={APP_UI.btnSecondary}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Reject Closure
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onOpenApprove(request)
                  }}
                  className={APP_UI.btnPrimary}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Approve Closure
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </ModalShell>
  )
}

function ApproveClosureModal({ requestId, onClose, onApproved }) {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [detail, setDetail] = useState(null)

  const [approvalNote, setApprovalNote] = useState('')
  const [confirmAcknowledged, setConfirmAcknowledged] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const loadDetail = useCallback(
    async (signal) => {
      setLoading(true)
      setLoadError('')
      try {
        const res = await fetchSuperAdminClosureRequestDetails(requestId, signal)
        setDetail(res)
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
          return
        }
        setLoadError(
          extractSuperAdminApiError(
            err,
            'Unable to verify company closure details.'
          )
        )
      } finally {
        setLoading(false)
      }
    },
    [requestId]
  )

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadDetail(controller.signal))
    return () => controller.abort()
  }, [loadDetail])

  const request = detail?.request || null
  const warnings = detail?.warnings || []

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    setSubmitError('')
    if (approvalNote.trim().length < 5) {
      setSubmitError('Enter an approval note of at least 5 characters.')
      return
    }
    if (!confirmAcknowledged) {
      setSubmitError(
        'Acknowledge that approving closure closes the company and revokes all user sessions.'
      )
      return
    }

    setIsSubmitting(true)
    try {
      const res = await approveSuperAdminClosureRequest(requestId, {
        approvalNote: approvalNote.trim(),
        confirmAcknowledged,
      })
      await onApproved(res.message || 'Company closure approved.')
      onClose()
    } catch (err) {
      setSubmitError(
        extractSuperAdminApiError(
          err,
          'Unable to approve company closure request.'
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <ModalShell
      isOpen
      title="Approve Company Closure"
      subtitle={
        request
          ? `${request.company?.companyName || ''} • Request #${requestId}`
          : `Request #${requestId}`
      }
      size="md"
      disabled={isSubmitting}
      onClose={onClose}
    >
      <div className={APP_UI.modalFormCompact}>
        {loading ? (
          <AppLoadingState message="Checking company state and operational warnings..." />
        ) : loadError ? (
          <AppErrorState message={loadError} onRetry={() => loadDetail()} />
        ) : request ? (
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {submitError ? (
              <StatusBanner
                tone="error"
                title="Approval blocked"
                message={submitError}
              />
            ) : null}

            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 text-xs">
              <p className="font-semibold text-[#111111]">
                {request.company?.companyName}
              </p>
              <p className="mt-1 text-[#4B5563]">
                Requested by {request.requestedAdmin?.fullName} (@
                {request.requestedAdmin?.username}) on{' '}
                {formatDateTime(request.requestedAt)}
              </p>
            </div>

            {warnings.length > 0 ? (
              <div className="rounded-lg border border-[#F59E0B] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                <p className="font-semibold">Operational Warnings</p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {warnings.map((warning, idx) => (
                    <li key={warning?.code || idx}>
                      {typeof warning === 'string' ? warning : warning?.label}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div>
              <label
                htmlFor="closure-approval-note"
                className="mb-1 block text-xs font-medium text-[#111111]"
              >
                Approval Note
              </label>
              <textarea
                id="closure-approval-note"
                rows={3}
                value={approvalNote}
                onChange={(e) => setApprovalNote(e.target.value)}
                disabled={isSubmitting}
                placeholder="Document closure approval verification notes..."
                className={APP_UI.inputBase}
                required
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-[#111111]">
              <input
                type="checkbox"
                checked={confirmAcknowledged}
                onChange={(e) => setConfirmAcknowledged(e.target.checked)}
                disabled={isSubmitting}
                className="mt-0.5 h-4 w-4 rounded border-[#D1D5DB] text-[#111111] focus:ring-[#111111]"
              />
              <span>
                Confirm closing this company immediately, invalidating all active
                Admin, Manager, Collector, and Customer sessions while retaining
                records during the configured retention period.
              </span>
            </label>

            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] pt-3">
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
                disabled={
                  isSubmitting ||
                  approvalNote.trim().length < 5 ||
                  !confirmAcknowledged
                }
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
                  'Approve Closure'
                )}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </ModalShell>
  )
}

function RejectClosureModal({ request, onClose, onRejected }) {
  const [rejectionReason, setRejectionReason] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    setSubmitError('')
    if (rejectionReason.trim().length < 5) {
      setSubmitError('Provide a clear rejection reason (at least 5 characters).')
      return
    }

    setIsSubmitting(true)
    try {
      const res = await rejectSuperAdminClosureRequest(request.id, {
        rejectionReason: rejectionReason.trim(),
      })
      await onRejected(res.message || 'Company closure request rejected.')
      onClose()
    } catch (err) {
      setSubmitError(
        extractSuperAdminApiError(
          err,
          'Unable to reject company closure request.'
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <ModalShell
      isOpen
      title="Reject Company Closure Request"
      subtitle={`${request.company?.companyName || ''} • Request #${request.id}`}
      size="sm"
      disabled={isSubmitting}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 p-6">
        {submitError ? (
          <StatusBanner
            tone="error"
            title="Rejection failed"
            message={submitError}
          />
        ) : null}

        <p className="text-xs text-[#4B5563]">
          Rejecting this request keeps{' '}
          <span className="font-semibold text-[#111111]">
            {request.company?.companyName}
          </span>{' '}
          active and notifies its primary Admin with your reason.
        </p>

        <div>
          <label
            htmlFor="closure-rejection-reason"
            className="mb-1 block text-xs font-medium text-[#111111]"
          >
            Rejection Reason
          </label>
          <textarea
            id="closure-rejection-reason"
            rows={3}
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            disabled={isSubmitting}
            placeholder="Explain why this company closure request cannot be approved yet..."
            className={APP_UI.inputBase}
            required
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-[#E5E7EB] pt-3">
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
            disabled={isSubmitting || rejectionReason.trim().length < 5}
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

export default function SuperAdminClosureRequestsPage() {
  const [statusFilter, setStatusFilter] = useState('Pending')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const [requests, setRequests] = useState([])
  const [counts, setCounts] = useState({
    all: 0,
    Pending: 0,
    Approved: 0,
    Rejected: 0,
    Cancelled: 0,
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
  const [approveRequestId, setApproveRequestId] = useState(null)
  const [rejectRequest, setRejectRequest] = useState(null)

  const loadRequests = useCallback(
    async (signal) => {
      setLoading(true)
      setError('')
      try {
        const res = await fetchSuperAdminClosureRequests({
          status: statusFilter,
          search,
          page,
          limit: 15,
          signal,
        })
        setRequests(res.items || [])
        if (res.counts) {
          setCounts(res.counts)
        }
        setPagination(
          res.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 }
        )
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
          return
        }
        setError(
          extractSuperAdminApiError(
            err,
            'Unable to load company closure requests.'
          )
        )
      } finally {
        setLoading(false)
      }
    },
    [statusFilter, search, page]
  )

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadRequests(controller.signal))
    return () => controller.abort()
  }, [loadRequests])

  const handleSearchSubmit = (event) => {
    event.preventDefault()
    setPage(1)
    setSearch(searchInput.trim())
  }

  const handleResetFilters = () => {
    setSearchInput('')
    setSearch('')
    setStatusFilter('Pending')
    setPage(1)
  }

  const handleActionComplete = async (message) => {
    setBannerMessage(message)
    await loadRequests()
  }

  return (
    <SuperAdminLayout title="Company Closure Requests">
      <div className={APP_UI.pageContainer}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white p-1">
            {STATUS_TABS.map((tab) => {
              const active = statusFilter === tab.key
              const count = counts[tab.key] ?? 0
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(tab.key)
                    setPage(1)
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'bg-[#111111] text-white'
                      : 'text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111111]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#F3F4F6] text-[#111111]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              )
            })}
          </div>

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

        {bannerMessage ? (
          <StatusBanner
            tone="info"
            title="Updated"
            message={bannerMessage}
          />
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
                  placeholder="Search company name, email, or primary Admin..."
                  className={APP_UI.filterSearch}
                />
              </div>

              <div className={APP_UI.filterGroup}>
                <button type="submit" className={APP_UI.btnPrimary}>
                  Search
                </button>
                {search || statusFilter !== 'Pending' ? (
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
            <AppLoadingState message="Loading company closure requests..." />
          ) : error && requests.length === 0 ? (
            <AppErrorState message={error} onRetry={() => loadRequests()} />
          ) : requests.length === 0 ? (
            <AppEmptyState
              icon={ShieldAlert}
              message="No company closure requests match the current filter."
            />
          ) : (
            <>
              <div className={APP_UI.mobileCardList}>
                {requests.map((item) => {
                  const isPending = item.status === 'Pending'
                  const metrics = item.liveMetrics || item.snapshots || {}
                  const activeLoansCount =
                    metrics.totalLoans ?? metrics.loans ?? 0
                  const outstandingAmt =
                    metrics.outstandingLoanAmount ??
                    metrics.outstandingAmount ??
                    0
                  return (
                    <div key={item.id} className={APP_UI.mobileCardItem}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold text-[#111111]">
                            #{item.id} • {item.company?.companyName || '-'}
                          </p>
                          <p className="mt-0.5 text-xs text-[#6B7280]">
                            Admin: {item.requestedAdmin?.fullName || '-'} (
                            {item.requestedAdmin?.mobileNumber || '-'})
                          </p>
                        </div>
                        <ClosureRequestStatusBadge status={item.status} />
                      </div>

                      <p className="text-xs text-[#374151]">
                        {item.requestReason}
                      </p>

                      <dl className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <dt className="text-[11px] text-[#6B7280]">
                            Requested At
                          </dt>
                          <dd className="mt-0.5 text-[#111111]">
                            {formatDate(item.requestedAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#6B7280]">
                            Loans / Outstanding
                          </dt>
                          <dd className="mt-0.5 text-[#111111]">
                            {activeLoansCount} loans •{' '}
                            {formatCurrency(outstandingAmt)}
                          </dd>
                        </div>
                      </dl>

                      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F3F4F6] pt-2.5">
                        <button
                          type="button"
                          onClick={() => setDetailRequestId(item.id)}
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
                              className={APP_UI.rowBtn}
                            >
                              <CheckCircle2
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => setRejectRequest(item)}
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
                <table className={APP_UI.table}>
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>ID</th>
                      <th className={APP_UI.tableHeadCell}>Company</th>
                      <th className={APP_UI.tableHeadCell}>Primary Admin</th>
                      <th className={APP_UI.tableHeadCell}>Requested</th>
                      <th className={APP_UI.tableHeadCell}>Reason</th>
                      <th className={APP_UI.tableHeadCell}>Snapshot</th>
                      <th className={APP_UI.tableHeadCell}>Status</th>
                      <th className={APP_UI.tableHeadCellRight}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {requests.map((item) => {
                      const isPending = item.status === 'Pending'
                      const metrics = item.liveMetrics || item.snapshots || {}
                      const loansCount = metrics.totalLoans ?? metrics.loans ?? 0
                      const outstandingAmt =
                        metrics.outstandingLoanAmount ??
                        metrics.outstandingAmount ??
                        0
                      return (
                        <tr key={item.id} className={APP_UI.tableBodyRow}>
                          <td className={APP_UI.tableCell}>#{item.id}</td>
                          <td className={APP_UI.tableCellStrong}>
                            {item.company?.companyName || '-'}
                          </td>
                          <td className={APP_UI.tableCell}>
                            <div>{item.requestedAdmin?.fullName || '-'}</div>
                            <div className="font-mono text-[11px] text-[#6B7280]">
                              {item.requestedAdmin?.mobileNumber || '-'}
                            </div>
                          </td>
                          <td className={APP_UI.tableCell}>
                            {formatDate(item.requestedAt)}
                          </td>
                          <td className="max-w-[220px] truncate px-4 py-3 text-xs text-[#374151]">
                            {item.requestReason}
                          </td>
                          <td className={APP_UI.tableCell}>
                            <div>
                              {metrics.activeUsers ?? 0} users • {loansCount}{' '}
                              loans
                            </div>
                            <div className="text-[11px] text-[#6B7280]">
                              Out: {formatCurrency(outstandingAmt)}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <ClosureRequestStatusBadge status={item.status} />
                          </td>
                          <td className={APP_UI.tableCellActions}>
                            <div className={APP_UI.tableActionsWrap}>
                              <button
                                type="button"
                                onClick={() => setDetailRequestId(item.id)}
                                className={APP_UI.rowBtn}
                              >
                                <Eye
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                View
                              </button>
                              {isPending ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setApproveRequestId(item.id)}
                                    className={APP_UI.rowBtn}
                                  >
                                    <CheckCircle2
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRejectRequest(item)}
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

      {detailRequestId ? (
        <ClosureDetailModal
          requestId={detailRequestId}
          onClose={() => setDetailRequestId(null)}
          onOpenApprove={(req) => setApproveRequestId(req.id)}
          onOpenReject={(req) => setRejectRequest(req)}
        />
      ) : null}

      {approveRequestId ? (
        <ApproveClosureModal
          requestId={approveRequestId}
          onClose={() => setApproveRequestId(null)}
          onApproved={handleActionComplete}
        />
      ) : null}

      {rejectRequest ? (
        <RejectClosureModal
          request={rejectRequest}
          onClose={() => setRejectRequest(null)}
          onRejected={handleActionComplete}
        />
      ) : null}
    </SuperAdminLayout>
  )
}
