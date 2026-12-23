import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  ShieldAlert,
  XCircle,
} from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  acknowledgeClosureRejection,
  downloadCompanyClosureExport,
  getCompanyClosureWorkspace,
  submitCompanyClosureRequest,
  withdrawCompanyClosureRequest,
} from '../../services/companyClosureService'
import { formatLoanDateTime } from '../../utils/loanFormat'
import { AppErrorState, AppLoadingState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import PasswordField from '../ui/PasswordField'
import StatusBanner from '../ui/StatusBanner'

const CLOSURE_WARNING_TEXT =
  "Closing your company account will disable access for all users belonging to this company. Your company's financial records and other data will be retained according to the configured data retention policy. Permanent deletion is a separate process and may not be reversible."

function ClosureStatusBadge({ status }) {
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

function SummaryStat({ label, value, mono = false }) {
  return (
    <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5">
      <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
        {label}
      </p>
      <p
        className={`mt-1 text-sm font-semibold text-[#111111] ${
          mono ? 'font-mono' : 'tabular-nums'
        }`}
      >
        {value}
      </p>
    </div>
  )
}

export default function CompanyClosureSection() {
  const [workspace, setWorkspace] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [banner, setBanner] = useState({ tone: 'info', message: '' })

  const [isExporting, setIsExporting] = useState(false)
  const [isWithdrawing, setIsWithdrawing] = useState(false)

  // Modal form state
  const [modalOpen, setModalOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirmedCompanyName, setConfirmedCompanyName] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [confirmAcknowledged, setConfirmAcknowledged] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const loadWorkspace = useCallback(async (signal) => {
    setLoading(true)
    setLoadError('')
    try {
      const data = await getCompanyClosureWorkspace(signal)
      setWorkspace(data)
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
      setLoadError(
        extractApiError(err, 'Unable to load company account closure status.')
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadWorkspace(controller.signal))
    return () => controller.abort()
  }, [loadWorkspace])

  const openModal = () => {
    setReason('')
    setConfirmedCompanyName('')
    setCurrentPassword('')
    setConfirmAcknowledged(false)
    setFieldErrors({})
    setSubmitError('')
    setModalOpen(true)
  }

  const handleDownloadExport = async () => {
    if (isExporting) return
    setIsExporting(true)
    setBanner({ tone: 'info', message: '' })
    try {
      const res = await downloadCompanyClosureExport()
      setBanner({
        tone: 'success',
        message: `Company data export "${res.fileName}" downloaded and verified.`,
      })
      await loadWorkspace()
    } catch (err) {
      setBanner({
        tone: 'error',
        message: extractApiError(err, 'Unable to export company data.'),
      })
    } finally {
      setIsExporting(false)
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting || !workspace?.company) return

    const nextErrors = {}
    const trimmedReason = reason.trim().replace(/\s+/g, ' ')
    const trimmedName = confirmedCompanyName.trim()

    if (!trimmedReason || trimmedReason.length < 10) {
      nextErrors.reason = 'Closure reason must be at least 10 characters.'
    } else if (trimmedReason.length > 500) {
      nextErrors.reason = 'Closure reason must not exceed 500 characters.'
    }

    if (!trimmedName) {
      nextErrors.confirmedCompanyName = 'Please enter your exact company name.'
    } else if (trimmedName !== workspace.company.companyName) {
      nextErrors.confirmedCompanyName =
        'Company name must match your registered company name exactly.'
    }

    if (!currentPassword) {
      nextErrors.currentPassword = 'Current Admin password is required.'
    }

    if (!confirmAcknowledged) {
      nextErrors.confirmAcknowledged =
        'You must confirm that you understand the consequences of closing the company.'
    }

    setFieldErrors(nextErrors)
    setSubmitError('')
    if (Object.keys(nextErrors).length > 0) return

    setIsSubmitting(true)
    try {
      const res = await submitCompanyClosureRequest({
        reason: trimmedReason,
        confirmedCompanyName: trimmedName,
        currentPassword,
        confirmAcknowledged: true,
      })
      setModalOpen(false)
      setBanner({
        tone: 'info',
        message:
          res?.message ||
          'Company closure request submitted for Super Admin review.',
      })
      await loadWorkspace()
    } catch (err) {
      setSubmitError(
        extractApiError(err, 'Unable to submit company closure request.')
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleWithdraw = async () => {
    const reqId = workspace?.latestRequest?.id
    if (!reqId || isWithdrawing) return
    setIsWithdrawing(true)
    setBanner({ tone: 'info', message: '' })
    try {
      await withdrawCompanyClosureRequest(reqId)
      setBanner({
        tone: 'success',
        message: 'Company closure request withdrawn. Your company remains active.',
      })
      await loadWorkspace()
    } catch (err) {
      setBanner({
        tone: 'error',
        message: extractApiError(err, 'Unable to withdraw closure request.'),
      })
    } finally {
      setIsWithdrawing(false)
    }
  }

  const handleAcknowledgeRejection = async () => {
    const reqId = workspace?.latestRequest?.id
    if (!reqId) return
    try {
      await acknowledgeClosureRejection(reqId)
      await loadWorkspace()
    } catch {
      // Non-blocking dismissal
    }
  }

  const company = workspace?.company
  const stats = workspace?.stats
  const latestRequest = workspace?.latestRequest
  const history = workspace?.history || []
  const isPrimaryAdmin = Boolean(workspace?.isPrimaryAdmin)
  const hasPending = latestRequest?.status === 'Pending'
  const showRejectionNotice =
    latestRequest?.status === 'Rejected' &&
    !latestRequest?.notificationAcknowledgedAt

  const trimmedReason = reason.trim().replace(/\s+/g, ' ')
  const expectedCompanyName = String(company?.companyName || '').trim()
  const isReasonValid =
    trimmedReason.length >= 10 && trimmedReason.length <= 500
  const isCompanyNameMatch =
    Boolean(expectedCompanyName) &&
    confirmedCompanyName.trim() === expectedCompanyName
  const canSubmit =
    isReasonValid &&
    isCompanyNameMatch &&
    Boolean(currentPassword) &&
    confirmAcknowledged &&
    !isSubmitting

  return (
    <section className={APP_UI.sectionCard}>
      <div className={APP_UI.sectionCardHeader}>
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-[#111111]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#111111]">
            Close Company Account
          </h3>
        </div>
        {company ? (
          <ClosureStatusBadge status={company.effectiveStatus || company.status} />
        ) : null}
      </div>

      {loading ? (
        <AppLoadingState message="Loading company closure workspace..." />
      ) : loadError ? (
        <AppErrorState message={loadError} onRetry={() => loadWorkspace()} />
      ) : (
        <div className="flex flex-col gap-5 p-6">
          {banner.message ? (
            <StatusBanner
              tone={banner.tone}
              message={banner.message}
              onDismiss={() => setBanner({ tone: 'info', message: '' })}
            />
          ) : null}

          {showRejectionNotice ? (
            <div className="rounded-xl border border-[#111111] bg-[#FAFAFA] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#111111]">
                    Closure Request Rejected
                  </p>
                  <p className="mt-1 text-xs text-[#4B5563]">
                    Reason: {latestRequest.rejectionReason}
                  </p>
                  <p className="mt-1 text-[11px] text-[#6B7280]">
                    Reviewed on {formatLoanDateTime(latestRequest.reviewedAt)} •
                    Company remains active.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAcknowledgeRejection}
                  className={APP_UI.rowBtn}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ) : null}

          <div className="rounded-xl border border-[#111111] bg-[#FAFAFA] p-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]"
                aria-hidden="true"
              />
              <p className="text-xs leading-relaxed text-[#111111]">
                {CLOSURE_WARNING_TEXT}
              </p>
            </div>
          </div>

          {/* Company Overview & Record Summary */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryStat label="Company Name" value={company?.companyName || '-'} />
            <SummaryStat
              label="Company ID"
              value={company?.id ? `#${company.id}` : '-'}
              mono
            />
            <SummaryStat
              label="Registered Admin"
              value={
                company?.primaryAdmin
                  ? `${company.primaryAdmin.fullName} (${company.primaryAdmin.username})`
                  : '-'
              }
            />
            <SummaryStat
              label="Company Status"
              value={company?.effectiveStatus || company?.status || 'Active'}
            />
            <SummaryStat label="Active Users" value={stats?.activeUsers ?? 0} />
            <SummaryStat label="Customers" value={stats?.customersCount ?? 0} />
            <SummaryStat label="Loans" value={stats?.loansCount ?? 0} />
            <SummaryStat
              label="Collection Records"
              value={stats?.collectionsCount ?? 0}
            />
          </div>

          {!isPrimaryAdmin ? (
            <StatusBanner
              tone="info"
              message="Only the Primary Registered Company Admin can initiate or withdraw company closure requests or download the full company closure export."
            />
          ) : null}

          {/* Pending Request Card */}
          {hasPending ? (
            <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[#111111]">
                      Pending Closure Request #{latestRequest.id}
                    </span>
                    <ClosureStatusBadge status={latestRequest.status} />
                  </div>
                  <p className="mt-1.5 text-xs text-[#4B5563]">
                    Submitted on {formatLoanDateTime(latestRequest.requestedAt)} •
                    Company remains operational pending Super Admin approval.
                  </p>
                  <p className="mt-1.5 text-xs text-[#111111]">
                    <span className="font-medium text-[#6B7280]">Reason:</span>{' '}
                    {latestRequest.requestReason}
                  </p>
                </div>

                {isPrimaryAdmin ? (
                  <button
                    type="button"
                    onClick={handleWithdraw}
                    disabled={isWithdrawing}
                    className={APP_UI.btnSecondary}
                  >
                    {isWithdrawing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {isWithdrawing ? 'Withdrawing...' : 'Withdraw Request'}
                    </span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Actions Bar */}
          {isPrimaryAdmin ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadExport}
                  disabled={isExporting}
                  className={APP_UI.btnSecondary}
                >
                  {isExporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {isExporting
                      ? 'Generating Export...'
                      : 'Download Company Data Export'}
                  </span>
                </button>
                {company?.lastExportVerifiedAt ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#4B5563]">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#111111]" aria-hidden="true" />
                    Verified {formatLoanDateTime(company.lastExportVerifiedAt)}
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                onClick={openModal}
                disabled={hasPending || company?.status !== 'Active'}
                className={APP_UI.btnOutlineDark}
              >
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Request Company Closure</span>
              </button>
            </div>
          ) : null}

          {/* Recent Closure Request History */}
          {history.length > 0 ? (
            <div className="border-t border-[#E5E7EB] pt-4">
              <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                Closure Request History
              </h4>
              <div className="divide-y divide-[#E5E7EB] rounded-lg border border-[#E5E7EB]">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-medium text-[#111111]">
                          #{item.id}
                        </span>
                        <ClosureStatusBadge status={item.status} />
                        <span className="text-[#6B7280]">
                          {formatLoanDateTime(item.requestedAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-[#4B5563]">{item.requestReason}</p>
                      {item.rejectionReason ? (
                        <p className="mt-0.5 text-[11px] text-[#111111]">
                          Rejection note: {item.rejectionReason}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      <ModalShell
        isOpen={modalOpen}
        title="Close Company Account"
        subtitle={company ? `${company.companyName} (#${company.id})` : ''}
        size="md"
        disabled={isSubmitting}
        onClose={() => !isSubmitting && setModalOpen(false)}
      >
        <form
          key={modalOpen ? 'closure-modal-open' : 'closure-modal-closed'}
          onSubmit={handleSubmit}
          noValidate
          autoComplete="off"
          className={APP_UI.modalFormBody}
        >
          {submitError ? (
            <StatusBanner tone="error" message={submitError} />
          ) : null}

          <div className="rounded-lg border border-[#111111] bg-[#FAFAFA] p-3.5 text-xs leading-relaxed text-[#111111]">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]"
                aria-hidden="true"
              />
              <span>{CLOSURE_WARNING_TEXT}</span>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="closure-reason"
              className="block text-xs font-medium text-[#111111]"
            >
              Closure Reason <span className="text-[#6B7280]">*</span>
            </label>
            <textarea
              id="closure-reason"
              name="closureReasonDescription"
              rows={3}
              maxLength={500}
              value={reason}
              disabled={isSubmitting}
              autoComplete="off"
              onChange={(e) => {
                setReason(e.target.value)
                if (fieldErrors.reason) {
                  setFieldErrors((p) => ({ ...p, reason: '' }))
                }
              }}
              placeholder="Explain why your company is closing its Loan Pro workspace"
              className="min-h-[88px] w-full resize-y rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5 text-base text-[#111111] placeholder:text-[#9CA3AF] transition-colors hover:border-[#9CA3AF] focus:border-[#111111] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB] disabled:text-[#6B7280] sm:text-sm"
            />
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B7280]">
              <span>
                {fieldErrors.reason ? (
                  <span className="font-medium text-[#111111]">
                    {fieldErrors.reason}
                  </span>
                ) : (
                  'Minimum 10 characters required.'
                )}
              </span>
              <span className="tabular-nums">{trimmedReason.length}/500</span>
            </div>
          </div>

          <PasswordField
            id="closure-current-password"
            name="closureAdminAuthVerify"
            label="Current Admin Password"
            value={currentPassword}
            disabled={isSubmitting}
            required
            onChange={(e) => {
              setCurrentPassword(e.target.value)
              if (fieldErrors.currentPassword) {
                setFieldErrors((p) => ({ ...p, currentPassword: '' }))
              }
            }}
            error={fieldErrors.currentPassword}
            compact
            autoComplete="new-password"
          />

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="closure-confirm-name"
              className="block text-xs font-medium text-[#111111]"
            >
              Type Exact Company Name ({company?.companyName}){' '}
              <span className="text-[#6B7280]">*</span>
            </label>
            <input
              id="closure-confirm-name"
              name="closureOrganizationPhrase"
              type="text"
              value={confirmedCompanyName}
              disabled={isSubmitting}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-lpignore="true"
              data-1p-ignore="true"
              onChange={(e) => {
                setConfirmedCompanyName(e.target.value)
                if (fieldErrors.confirmedCompanyName) {
                  setFieldErrors((p) => ({ ...p, confirmedCompanyName: '' }))
                }
              }}
              placeholder={company?.companyName || 'Enter exact company name'}
              className={APP_UI.modalInput}
            />
            {fieldErrors.confirmedCompanyName ? (
              <p className="text-xs font-medium text-[#111111]">
                {fieldErrors.confirmedCompanyName}
              </p>
            ) : confirmedCompanyName.trim() && !isCompanyNameMatch ? (
              <p className="text-[11px] text-[#6B7280]">
                Enter &ldquo;{company?.companyName}&rdquo; exactly (case-sensitive).
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 text-xs leading-relaxed text-[#111111]">
              <input
                type="checkbox"
                checked={confirmAcknowledged}
                disabled={isSubmitting}
                onChange={(e) => {
                  setConfirmAcknowledged(e.target.checked)
                  if (fieldErrors.confirmAcknowledged) {
                    setFieldErrors((p) => ({ ...p, confirmAcknowledged: '' }))
                  }
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#D1D5DB] accent-[#111111]"
              />
              <span>
                I confirm that I am authorized to close{' '}
                <strong>{company?.companyName}</strong> and understand that
                approval will disable access for all company users.
              </span>
            </label>
            {fieldErrors.confirmAcknowledged ? (
              <p className="text-xs font-medium text-[#111111]">
                {fieldErrors.confirmAcknowledged}
              </p>
            ) : null}
          </div>

          <div className={APP_UI.modalFooter}>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              disabled={isSubmitting}
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className={APP_UI.btnPrimary}
            >
              {isSubmitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : null}
              <span>
                {isSubmitting ? 'Submitting...' : 'Submit Closure Request'}
              </span>
            </button>
          </div>
        </form>
      </ModalShell>
    </section>
  )
}
