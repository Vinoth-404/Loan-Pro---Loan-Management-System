import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Trash2, XCircle } from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  cancelAccountDeletionRequest,
  getMyAccountDeletionRequest,
  submitAccountDeletionRequest,
} from '../../services/accountDeletionService'
import { formatLoanDateTime } from '../../utils/loanFormat'
import { AppErrorState, AppLoadingState } from '../ui/DataStates'
import ModalShell from '../ui/ModalShell'
import PasswordField from '../ui/PasswordField'
import StatusBanner from '../ui/StatusBanner'
import { APP_UI } from '../ui/layoutTokens'

function RequestStatusBadge({ status }) {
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

export default function AccountDeletionDangerZone() {
  const [latestRequest, setLatestRequest] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [banner, setBanner] = useState({ tone: 'info', message: '' })

  const [modalOpen, setModalOpen] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [reason, setReason] = useState('')
  const [confirmAcknowledged, setConfirmAcknowledged] = useState(false)
  const [formErrors, setFormErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)

  const loadMyRequest = useCallback(async (signal) => {
    setLoading(true)
    setLoadError('')
    try {
      const data = await getMyAccountDeletionRequest(signal)
      setLatestRequest(data?.request || null)
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
      setLoadError(
        extractApiError(err, 'Unable to load account deletion request status.')
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadMyRequest(controller.signal))
    return () => controller.abort()
  }, [loadMyRequest])

  const openModal = () => {
    setCurrentPassword('')
    setReason('')
    setConfirmAcknowledged(false)
    setFormErrors({})
    setSubmitError('')
    setModalOpen(true)
  }

  const closeModal = () => {
    if (isSubmitting) return
    setModalOpen(false)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    const nextErrors = {}
    const trimmedReason = reason.trim().replace(/\s+/g, ' ')
    if (!currentPassword) {
      nextErrors.currentPassword = 'Current password is required.'
    }
    if (trimmedReason.length < 10 || trimmedReason.length > 500) {
      nextErrors.reason =
        'Please provide a reason between 10 and 500 characters.'
    }
    if (!confirmAcknowledged) {
      nextErrors.confirmAcknowledged =
        'You must confirm that you understand the consequences.'
    }

    setFormErrors(nextErrors)
    setSubmitError('')
    if (Object.keys(nextErrors).length > 0) return

    setIsSubmitting(true)
    try {
      const res = await submitAccountDeletionRequest({
        currentPassword,
        reason: trimmedReason,
        confirmAcknowledged: true,
      })
      setLatestRequest(res.request || null)
      setModalOpen(false)
      setBanner({
        tone: 'info',
        message:
          res.message ||
          'Account deletion request submitted for Super Admin review.',
      })
    } catch (err) {
      setSubmitError(
        extractApiError(
          err,
          'Unable to submit account deletion request. Verify your password and try again.'
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleCancelRequest = async () => {
    if (!latestRequest?.id || isCancelling) return
    setIsCancelling(true)
    setBanner({ tone: 'info', message: '' })
    try {
      const res = await cancelAccountDeletionRequest(latestRequest.id)
      setLatestRequest(res.request || null)
      setBanner({
        tone: 'info',
        message: res.message || 'Account deletion request cancelled.',
      })
    } catch (err) {
      setBanner({
        tone: 'error',
        message: extractApiError(
          err,
          'Unable to cancel your account deletion request.'
        ),
      })
    } finally {
      setIsCancelling(false)
    }
  }

  const isPending = latestRequest?.status === 'Pending'
  const isApproved = latestRequest?.status === 'Approved'
  const isRejected = latestRequest?.status === 'Rejected'
  const isCancelled = latestRequest?.status === 'Cancelled'

  return (
    <section className="flex flex-col overflow-hidden rounded-xl border border-[#111111] bg-white">
      <div className={APP_UI.sectionCardHeader}>
        <div className="flex items-center gap-2">
          <AlertTriangle
            className="h-4 w-4 text-[#111111]"
            aria-hidden="true"
          />
          <h3 className="text-sm font-semibold text-[#111111]">Danger Zone</h3>
        </div>
        {latestRequest ? <RequestStatusBadge status={latestRequest.status} /> : null}
      </div>

      <div className="flex flex-col gap-4 p-6">
        {banner.message ? (
          <StatusBanner tone={banner.tone} message={banner.message} />
        ) : null}

        {loading ? (
          <AppLoadingState message="Checking account deletion request status..." />
        ) : loadError ? (
          <AppErrorState
            message={loadError}
            onRetry={() => loadMyRequest()}
          />
        ) : (
          <>
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
              <div className="max-w-2xl">
                <h4 className="text-sm font-semibold text-[#111111]">
                  Request Account Deletion
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-[#4B5563]">
                  Submit a formal request to Super Admin to deactivate your own
                  Admin login account. Your account stays active until reviewed,
                  and all company customers, KYC records, loans, collections,
                  and financial accounts remain preserved.
                </p>
              </div>

              {!isPending && !isApproved ? (
                <button
                  type="button"
                  onClick={openModal}
                  className={APP_UI.btnOutlineDark}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Request Account Deletion</span>
                </button>
              ) : null}
            </div>

            {latestRequest ? (
              <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#111111]">
                      Request #{latestRequest.id}
                    </span>
                    <RequestStatusBadge status={latestRequest.status} />
                  </div>
                  <span className="text-[#6B7280]">
                    Submitted {formatLoanDateTime(latestRequest.requestedAt)}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      Submitted Reason
                    </dt>
                    <dd className="mt-1 text-[#111111]">
                      {latestRequest.requestReason}
                    </dd>
                  </div>

                  {isPending ? (
                    <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-3">
                      <p className="text-[#4B5563]">
                        Status: Pending Super Admin review. Your Admin login
                        remains active until approved.
                      </p>
                      <button
                        type="button"
                        onClick={handleCancelRequest}
                        disabled={isCancelling}
                        className={APP_UI.btnSecondary}
                      >
                        {isCancelling ? (
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {isCancelling ? 'Cancelling...' : 'Cancel Request'}
                        </span>
                      </button>
                    </div>
                  ) : null}

                  {isRejected ? (
                    <>
                      <div className="sm:col-span-2">
                        <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                          Rejection Reason
                        </dt>
                        <dd className="mt-1 font-medium text-[#111111]">
                          {latestRequest.reviewReason || 'No reason provided.'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                          Reviewed At
                        </dt>
                        <dd className="mt-0.5 text-[#111111]">
                          {latestRequest.reviewedAt
                            ? formatLoanDateTime(latestRequest.reviewedAt)
                            : '—'}
                        </dd>
                      </div>
                    </>
                  ) : null}

                  {isCancelled ? (
                    <div>
                      <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                        Cancelled At
                      </dt>
                      <dd className="mt-0.5 text-[#111111]">
                        {latestRequest.cancelledAt
                          ? formatLoanDateTime(latestRequest.cancelledAt)
                          : '—'}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            ) : null}
          </>
        )}
      </div>

      <ModalShell
        isOpen={modalOpen}
        title="Confirm Account Deletion Request"
        subtitle="Super Admin approval is required before your Admin login is deactivated."
        size="md"
        disabled={isSubmitting}
        onClose={closeModal}
      >
        <form
          onSubmit={handleSubmit}
          noValidate
          className={APP_UI.modalFormCompact}
        >
          {submitError ? (
            <StatusBanner
              tone="error"
              title="Request failed"
              message={submitError}
            />
          ) : null}

          <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 text-xs leading-relaxed text-[#4B5563]">
            Submitting this request notifies the platform Super Admin. If your
            account is the company&apos;s Primary Admin, Super Admin must transfer
            primary ownership to another Active Admin in your company before
            approval. Existing company data and financial records are never
            deleted.
          </div>

          <PasswordField
            id="admin-del-req-password"
            label="Current Password"
            value={currentPassword}
            onChange={(e) => {
              setCurrentPassword(e.target.value)
              if (formErrors.currentPassword) {
                setFormErrors((p) => ({ ...p, currentPassword: '' }))
              }
            }}
            error={formErrors.currentPassword}
            required
            compact
            autoComplete="current-password"
            disabled={isSubmitting}
          />

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="admin-del-req-reason"
              className="text-xs font-medium text-[#111111]"
            >
              Reason for Account Deletion{' '}
              <span className="text-[#6B7280]">*</span>
            </label>
            <textarea
              id="admin-del-req-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                if (formErrors.reason) {
                  setFormErrors((p) => ({ ...p, reason: '' }))
                }
              }}
              disabled={isSubmitting}
              placeholder="Explain why you want your Admin account deactivated..."
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB]"
            />
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B7280]">
              <span>
                {formErrors.reason ? (
                  <span className="font-medium text-[#111111]">
                    {formErrors.reason}
                  </span>
                ) : (
                  'Minimum 10 characters required.'
                )}
              </span>
              <span>{reason.trim().length}/500</span>
            </div>
          </div>

          <div>
            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#111111]">
              <input
                type="checkbox"
                checked={confirmAcknowledged}
                disabled={isSubmitting}
                onChange={(e) => {
                  setConfirmAcknowledged(e.target.checked)
                  if (formErrors.confirmAcknowledged) {
                    setFormErrors((p) => ({ ...p, confirmAcknowledged: '' }))
                  }
                }}
                className="mt-0.5 h-4 w-4 rounded border-[#D1D5DB] text-[#111111] focus:ring-[#111111]"
              />
              <span>
                I understand that once Super Admin approves this request, my
                Admin login will be deactivated, all active sessions will be
                revoked, and company records will remain intact.
              </span>
            </label>
            {formErrors.confirmAcknowledged ? (
              <p className="mt-1 text-xs font-medium text-[#111111]">
                {formErrors.confirmAcknowledged}
              </p>
            ) : null}
          </div>

          <div className={APP_UI.modalFooter}>
            <button
              type="button"
              onClick={closeModal}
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
                  Submitting...
                </>
              ) : (
                'Submit Deletion Request'
              )}
            </button>
          </div>
        </form>
      </ModalShell>
    </section>
  )
}
