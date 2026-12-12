import { useState } from 'react'
import {
  CheckCircle2,
  Eye,
  Loader2,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import { extractApiError } from '../../services/api'
import { formatKycStatusLabel } from '../../utils/kycValidation'
import { formatLoanDate, formatLoanDateTime } from '../../utils/loanFormat'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

function statusBadgeClass(status) {
  if (status === 'Verified') {
    return 'bg-[#111111] text-white'
  }
  if (status === 'Failed' || status === 'Rejected') {
    return 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
  }
  return 'border border-[#111111] bg-white text-[#111111]'
}

function buildShortReviewMessage(item) {
  if (item.kycStatus === 'Rejected' || item.kycStatus === 'Failed') {
    const reason =
      item.reviewRemarks ||
      item.decisionReason ||
      'Documents rejected during Admin review.'
    return `Rejected: ${reason}`
  }
  if (item.kycStatus === 'Verified') {
    return (
      item.reviewRemarks ||
      item.decisionReason ||
      'Verified after manual document check.'
    )
  }
  return 'Pending review. Check submitted documents before approving or rejecting.'
}

export default function AadhaarKycSection({
  customerName = '',
  verifications = [],
  canUpload = false,
  isAdmin = false,
  onOpenUpload,
  onViewFile,
  onReviewDecision,
  onPurgeFiles,
}) {
  const [reviewModal, setReviewModal] = useState({
    open: false,
    verification: null,
    action: 'approve',
  })
  const [docsChecked, setDocsChecked] = useState(false)
  const [remarks, setRemarks] = useState('')
  const [reviewError, setReviewError] = useState('')
  const [isReviewing, setIsReviewing] = useState(false)

  const [purgeTarget, setPurgeTarget] = useState(null)
  const [isPurging, setIsPurging] = useState(false)

  const openReview = (verification, action) => {
    setReviewModal({ open: true, verification, action })
    setDocsChecked(false)
    setRemarks('')
    setReviewError('')
  }

  const handleSubmitReview = async (e) => {
    e.preventDefault()
    if (!reviewModal.verification || isReviewing) return
    const v = reviewModal.verification
    const cleanRemarks = remarks.trim()
    const action = reviewModal.action

    if (action === 'approve' && !docsChecked) {
      setReviewError('Please confirm that you have checked the documents.')
      return
    }
    if (action === 'reject' && cleanRemarks.length < 3) {
      setReviewError('Please enter a reason for rejection.')
      return
    }

    setReviewError('')
    setIsReviewing(true)
    try {
      await onReviewDecision(v.id, {
        action,
        ...(action === 'approve' ? { documentsConfirmed: docsChecked } : {}),
        remarks: cleanRemarks,
      })
      setReviewModal({ open: false, verification: null, action: 'approve' })
    } catch (err) {
      setReviewError(
        extractApiError(err, 'Unable to update verification status.'),
      )
    } finally {
      setIsReviewing(false)
    }
  }

  const handleConfirmPurge = async () => {
    if (!purgeTarget || isPurging) return
    setIsPurging(true)
    try {
      await onPurgeFiles(purgeTarget.id)
      setPurgeTarget(null)
    } finally {
      setIsPurging(false)
    }
  }

  const activeVerification = reviewModal.verification
  const modalCustomerName =
    customerName || activeVerification?.customerRegisteredName || 'Customer'

  return (
    <section className={APP_UI.sectionCard}>
      <div className={APP_UI.sectionCardHeader}>
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#111111]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#111111]">
            Aadhaar KYC Verification
          </h3>
        </div>

        {canUpload ? (
          <button
            type="button"
            onClick={onOpenUpload}
            className={APP_UI.btnPrimary}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Upload Aadhaar KYC
          </button>
        ) : null}
      </div>

      {verifications.length === 0 ? (
        <div className="bg-white px-6 py-8 text-center text-xs text-[#6B7280]">
          No Aadhaar KYC document uploaded yet.
        </div>
      ) : (
        <div className="divide-y divide-[#E5E7EB] bg-white">
          {verifications.map((item) => {
            const displayCustomerName =
              customerName || item.customerRegisteredName || 'Customer'
            const shortMessage = buildShortReviewMessage(item)

            return (
              <div key={item.id} className="space-y-4 bg-white p-5">
                {/* 1. Customer Name & KYC Status */}
                <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-sm font-semibold text-[#111111]">
                      {displayCustomerName}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${statusBadgeClass(
                        item.kycStatus,
                      )}`}
                    >
                      {formatKycStatusLabel(item.kycStatus)}
                    </span>
                  </div>
                  <span className="text-xs text-[#6B7280]">
                    {formatLoanDateTime(item.createdAt)}
                  </span>
                </div>

                {/* 2. Submitted Document Previews */}
                <div className="flex flex-wrap items-center gap-2">
                  {item.hasAadhaarFile ? (
                    <button
                      type="button"
                      onClick={() =>
                        onViewFile(
                          item,
                          'aadhaar',
                          item.aadhaarFileName,
                          item.aadhaarMimeType,
                        )
                      }
                      className={APP_UI.rowBtn}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Aadhaar Document
                    </button>
                  ) : null}

                  {item.hasCustomerPhoto ? (
                    <button
                      type="button"
                      onClick={() =>
                        onViewFile(
                          item,
                          'photo',
                          item.photoFileName,
                          item.photoMimeType,
                        )
                      }
                      className={APP_UI.rowBtn}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Customer Photo
                    </button>
                  ) : null}

                  {item.documentsDeletedAt ? (
                    <span className="text-xs text-[#6B7280]">
                      Files purged {formatLoanDate(item.documentsDeletedAt)}
                    </span>
                  ) : null}
                </div>

                {/* 3. Review Message & Reviewer Info */}
                <div className="space-y-1">
                  <p className="text-xs leading-relaxed text-[#4B5563]">
                    {shortMessage}
                  </p>
                  {item.reviewedAt ? (
                    <p className="text-xs text-[#6B7280]">
                      Reviewed by {item.reviewedByName || 'Admin'} ·{' '}
                      {formatLoanDateTime(item.reviewedAt)} · Method:{' '}
                      {item.verificationMethod || 'MANUAL'}
                    </p>
                  ) : null}
                </div>

                {/* 4. Admin Actions (Bottom-Right) */}
                {isAdmin ? (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {item.kycStatus !== 'Verified' ? (
                      <button
                        type="button"
                        onClick={() => openReview(item, 'approve')}
                        className={APP_UI.rowBtnPrimary}
                      >
                        <CheckCircle2
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        Verify
                      </button>
                    ) : null}

                    {item.kycStatus !== 'Rejected' &&
                    item.kycStatus !== 'Failed' ? (
                      <button
                        type="button"
                        onClick={() => openReview(item, 'reject')}
                        className={APP_UI.rowBtn}
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Reject
                      </button>
                    ) : null}

                    {item.hasAadhaarFile || item.hasCustomerPhoto ? (
                      <button
                        type="button"
                        onClick={() => setPurgeTarget(item)}
                        className={APP_UI.rowBtn}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Purge Files
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}

      {/* Verify / Reject Modal */}
      <ModalShell
        isOpen={reviewModal.open}
        title={
          reviewModal.action === 'approve'
            ? 'Verify Customer KYC'
            : 'Reject Customer KYC'
        }
        size="sm"
        disabled={isReviewing}
        onClose={() =>
          setReviewModal({ open: false, verification: null, action: 'approve' })
        }
      >
        <form onSubmit={handleSubmitReview} className={APP_UI.modalFormCompact}>
          {reviewError ? <StatusBanner tone="error" message={reviewError} /> : null}

          {reviewModal.action === 'approve' && activeVerification ? (
            <>
              <div className="space-y-2.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#6B7280]">Customer Name</span>
                  <span className="font-semibold text-[#111111]">
                    {modalCustomerName}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#6B7280]">Current KYC Status</span>
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${statusBadgeClass(
                      activeVerification.kycStatus,
                    )}`}
                  >
                    {formatKycStatusLabel(activeVerification.kycStatus)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-2.5">
                  <span className="text-[#6B7280]">Submitted Files</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeVerification.hasAadhaarFile ? (
                      <button
                        type="button"
                        onClick={() =>
                          onViewFile(
                            activeVerification,
                            'aadhaar',
                            activeVerification.aadhaarFileName,
                            activeVerification.aadhaarMimeType,
                          )
                        }
                        className={APP_UI.rowBtn}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        Aadhaar Document
                      </button>
                    ) : null}

                    {activeVerification.hasCustomerPhoto ? (
                      <button
                        type="button"
                        onClick={() =>
                          onViewFile(
                            activeVerification,
                            'photo',
                            activeVerification.photoFileName,
                            activeVerification.photoMimeType,
                          )
                        }
                        className={APP_UI.rowBtn}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        Customer Photo
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              <p className="text-xs text-[#4B5563]">
                Please confirm that you have checked the customer&apos;s submitted
                documents.
              </p>

              <label className="flex items-center gap-2.5 text-xs font-medium text-[#111111]">
                <input
                  id="kyc-docs-checked-checkbox"
                  type="checkbox"
                  checked={docsChecked}
                  disabled={isReviewing}
                  onChange={(e) => setDocsChecked(e.target.checked)}
                  className="h-4 w-4 shrink-0 rounded border-[#D1D5DB] accent-[#111111]"
                />
                <span>I have checked the documents.</span>
              </label>

              <div>
                <label
                  htmlFor="aadhaar-review-remarks"
                  className={APP_UI.modalLabel}
                >
                  Remarks (Optional)
                </label>
                <textarea
                  id="aadhaar-review-remarks"
                  rows={2}
                  value={remarks}
                  disabled={isReviewing}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Optional remarks..."
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
                />
              </div>
            </>
          ) : null}

          {reviewModal.action === 'reject' ? (
            <div>
              <label
                htmlFor="aadhaar-review-remarks"
                className={APP_UI.modalLabel}
              >
                Reason for Rejection <span className="text-[#6B7280]">*</span>
              </label>
              <textarea
                id="aadhaar-review-remarks"
                rows={3}
                value={remarks}
                disabled={isReviewing}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Enter reason for rejection..."
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
              />
            </div>
          ) : null}

          <div className={APP_UI.modalFooter}>
            <button
              type="button"
              disabled={isReviewing}
              onClick={() =>
                setReviewModal({
                  open: false,
                  verification: null,
                  action: 'approve',
                })
              }
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isReviewing}
              className={APP_UI.btnPrimary}
            >
              {isReviewing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : null}
              <span>
                {reviewModal.action === 'approve'
                  ? 'Approve KYC'
                  : 'Confirm Rejection'}
              </span>
            </button>
          </div>
        </form>
      </ModalShell>

      {/* Purge Sensitive Files Modal */}
      <ModalShell
        isOpen={Boolean(purgeTarget)}
        title="Purge Stored KYC Files"
        size="sm"
        disabled={isPurging}
        onClose={() => setPurgeTarget(null)}
      >
        <div className={APP_UI.modalFormCompact}>
          <p className="text-xs leading-relaxed text-[#4B5563]">
            Permanently delete the uploaded Aadhaar document and customer photo
            files from storage? Verification history will be preserved.
          </p>
          <div className={APP_UI.modalFooter}>
            <button
              type="button"
              disabled={isPurging}
              onClick={() => setPurgeTarget(null)}
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isPurging}
              onClick={handleConfirmPurge}
              className={APP_UI.btnPrimary}
            >
              {isPurging ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Purge Files</span>
            </button>
          </div>
        </div>
      </ModalShell>
    </section>
  )
}
