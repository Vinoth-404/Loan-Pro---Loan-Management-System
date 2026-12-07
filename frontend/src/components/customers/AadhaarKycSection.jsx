import { useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Loader2,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import { extractApiError } from '../../services/api'
import { formatLoanDate, formatLoanDateTime } from '../../utils/loanFormat'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

function statusBadgeClass(status) {
  if (
    status === 'Verified' ||
    status === 'Matched' ||
    status === 'Valid'
  ) {
    return 'bg-[#111111] text-white'
  }
  if (
    status === 'Failed' ||
    status === 'Rejected' ||
    status === 'Mismatch' ||
    status === 'Invalid Signature'
  ) {
    return 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
  }
  return 'border border-[#111111] bg-white text-[#111111]'
}

function getQrStatusDetail(item) {
  if (!item.qrDetected) return 'Not Detected'
  if (item.qrVersion === 'malformed') return 'Unreadable Format'
  if (item.qrVersion === 'non-secure') return 'Standard QR'
  return item.qrVersion ? `Detected (${item.qrVersion})` : 'Detected'
}

function getSignatureLabel(item) {
  if (item.signatureVerified) return 'Verified'
  if (item.authenticityStatus === 'Invalid Signature') return 'Invalid'
  return 'Not Verified'
}

function formatPercent(score) {
  if (score === null || score === undefined || Number.isNaN(Number(score))) {
    return ''
  }
  return `${(Number(score) * 100).toFixed(1)}%`
}

function buildShortReviewMessage(item) {
  if (item.kycStatus === 'Rejected' || item.kycStatus === 'Failed') {
    const reason = item.reviewRemarks || item.decisionReason || 'Verification rejected.'
    return `Rejected: ${reason}`
  }
  if (item.kycStatus === 'Verified') {
    return item.reviewRemarks || 'Customer Aadhaar KYC is verified.'
  }
  if (item.kycStatus === 'Pre-check Passed') {
    return 'Documents uploaded and checked. Ready for verification review.'
  }
  if (item.kycStatus === 'Processing') {
    return 'Checking uploaded documents...'
  }
  if (item.uidaiQrStatus === 'Verified') {
    return 'QR verification completed. Ready to approve.'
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
  const [expandedIds, setExpandedIds] = useState({})
  const [reviewModal, setReviewModal] = useState({
    open: false,
    verification: null,
    action: 'approve',
  })
  const [docsChecked, setDocsChecked] = useState(false)
  const [qrResultSelection, setQrResultSelection] = useState('Pending')
  const [remarks, setRemarks] = useState('')
  const [reviewError, setReviewError] = useState('')
  const [isReviewing, setIsReviewing] = useState(false)

  const [purgeTarget, setPurgeTarget] = useState(null)
  const [isPurging, setIsPurging] = useState(false)

  const toggleDetails = (id) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const openReview = (verification, action) => {
    setReviewModal({ open: true, verification, action })
    setDocsChecked(false)
    setQrResultSelection(verification.uidaiQrStatus || 'Pending')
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
    if (
      action === 'record_qr' &&
      qrResultSelection === 'Failed' &&
      cleanRemarks.length < 3
    ) {
      setReviewError('Please enter a brief note when recording Failed.')
      return
    }

    setReviewError('')
    setIsReviewing(true)
    try {
      await onReviewDecision(v.id, {
        action,
        ...(action === 'record_qr' ? { uidaiQrStatus: qrResultSelection } : {}),
        ...(action === 'reject' ? { uidaiQrStatus: 'Failed' } : {}),
        remarks: cleanRemarks,
      })
      setReviewModal({ open: false, verification: null, action: 'approve' })
    } catch (err) {
      setReviewError(extractApiError(err, 'Unable to update verification status.'))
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
            const displayExtractedName =
              item.aadhaarVerifiedName || item.extractedTextName || ''
            const qrStatusLabel = item.uidaiQrStatus || 'Pending'
            const shortMessage = buildShortReviewMessage(item)
            const isExpanded = isAdmin && Boolean(expandedIds[item.id])
            const nameScorePct = formatPercent(item.nameMatchScore)
            const photoScorePct = formatPercent(item.photoConfidence)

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
                      {item.kycStatus}
                    </span>
                  </div>
                  <span className="text-xs text-[#6B7280]">
                    {formatLoanDateTime(item.createdAt)}
                  </span>
                </div>

                {/* 2 & 3. Previews + 4. QR Verification Status */}
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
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

                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-[#6B7280]">QR Verification:</span>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${statusBadgeClass(
                        qrStatusLabel,
                      )}`}
                    >
                      {qrStatusLabel}
                    </span>
                  </div>
                </div>

                {/* 5. One Short KYC Review Message */}
                <p className="text-xs leading-relaxed text-[#4B5563]">
                  {shortMessage}
                </p>

                {/* Admin-only Optional Technical Details */}
                {isExpanded ? (
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <span className="text-[#6B7280]">QR Status: </span>
                        <span className="font-medium text-[#111111]">
                          {getQrStatusDetail(item)}
                        </span>
                      </div>

                      <div>
                        <span className="text-[#6B7280]">Document Text: </span>
                        <span className="font-medium text-[#111111]">
                          {item.pdfTextExtracted ? 'Extracted' : 'Unavailable'}
                        </span>
                      </div>

                      <div>
                        <span className="text-[#6B7280]">Signature Check: </span>
                        <span className="font-medium text-[#111111]">
                          {getSignatureLabel(item)}
                        </span>
                      </div>

                      {item.nameMatchStatus &&
                      item.nameMatchStatus !== 'Not Evaluated' ? (
                        <div>
                          <span className="text-[#6B7280]">Name Check: </span>
                          <span className="font-medium text-[#111111]">
                            {item.nameMatchStatus}
                            {displayExtractedName ? ` (${displayExtractedName})` : ''}
                            {nameScorePct ? ` · ${nameScorePct}` : ''}
                          </span>
                        </div>
                      ) : null}

                      {item.photoMatchStatus &&
                      item.photoMatchStatus !== 'Not Evaluated' ? (
                        <div>
                          <span className="text-[#6B7280]">Photo Check: </span>
                          <span className="font-medium text-[#111111]">
                            {item.photoMatchStatus}
                            {photoScorePct ? ` (${photoScorePct})` : ''}
                          </span>
                        </div>
                      ) : null}

                      {item.dobMatchStatus &&
                      item.dobMatchStatus !== 'Not Evaluated' ? (
                        <div>
                          <span className="text-[#6B7280]">DOB Check: </span>
                          <span className="font-medium text-[#111111]">
                            {item.dobMatchStatus}
                            {item.aadhaarVerifiedDob
                              ? ` (${item.aadhaarVerifiedDob})`
                              : ''}
                          </span>
                        </div>
                      ) : null}

                      {item.aadhaarNumberMasked ? (
                        <div>
                          <span className="text-[#6B7280]">Masked Aadhaar: </span>
                          <span className="font-mono font-medium text-[#111111]">
                            {item.aadhaarNumberMasked}
                          </span>
                        </div>
                      ) : null}

                      {item.certificateName ? (
                        <div>
                          <span className="text-[#6B7280]">Certificate: </span>
                          <span className="font-medium text-[#111111]">
                            {item.certificateName}
                            {item.certificateStatus ? ` · ${item.certificateStatus}` : ''}
                            {item.certificateValidTo
                              ? ` (Exp ${formatLoanDate(item.certificateValidTo)})`
                              : ''}
                          </span>
                        </div>
                      ) : null}

                      {item.uidaiQrVerifiedAt ? (
                        <div>
                          <span className="text-[#6B7280]">QR Recorded By: </span>
                          <span className="font-medium text-[#111111]">
                            {item.uidaiQrVerifiedByName || 'Admin'} ·{' '}
                            {formatLoanDateTime(item.uidaiQrVerifiedAt)}
                          </span>
                        </div>
                      ) : null}

                      {item.reviewedAt ? (
                        <div>
                          <span className="text-[#6B7280]">Reviewed By: </span>
                          <span className="font-medium text-[#111111]">
                            {item.reviewedByName || 'Admin'} ·{' '}
                            {formatLoanDateTime(item.reviewedAt)}
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {item.hasExtractedPhoto ? (
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() =>
                            onViewFile(
                              item,
                              'extracted_photo',
                              `aadhaar-photo-${item.id}.png`,
                              'image/png',
                            )
                          }
                          className={APP_UI.rowBtn}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          View Extracted Photo
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* 6. Admin Technical Toggle (Bottom-Left) & Actions (Bottom-Right) */}
                <div className="flex flex-col-reverse justify-between gap-3 pt-1 sm:flex-row sm:items-center">
                  <div>
                    {isAdmin ? (
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => toggleDetails(item.id)}
                        className="inline-flex w-fit items-center gap-1 text-xs font-medium text-[#4B5563] hover:text-[#111111]"
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Technical Details
                      </button>
                    ) : null}
                  </div>

                  {isAdmin ? (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {!item.signatureVerified &&
                      item.kycStatus !== 'Verified' ? (
                        <button
                          type="button"
                          onClick={() => openReview(item, 'record_qr')}
                          className={APP_UI.rowBtn}
                        >
                          Record QR Result
                        </button>
                      ) : null}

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

                      {item.hasAadhaarFile ||
                      item.hasCustomerPhoto ||
                      item.hasExtractedPhoto ? (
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
              </div>
            )
          })}
        </div>
      )}

      {/* Verify / Reject / Record QR Modal */}
      <ModalShell
        isOpen={reviewModal.open}
        title={
          reviewModal.action === 'approve'
            ? 'Verify Customer KYC'
            : reviewModal.action === 'record_qr'
              ? 'Record QR Result'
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
                    {activeVerification.kycStatus}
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
                <label htmlFor="aadhaar-review-remarks" className={APP_UI.modalLabel}>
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
              <label htmlFor="aadhaar-review-remarks" className={APP_UI.modalLabel}>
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

          {reviewModal.action === 'record_qr' ? (
            <>
              <div>
                <label htmlFor="uidai-qr-select" className={APP_UI.modalLabel}>
                  QR Verification Result <span className="text-[#6B7280]">*</span>
                </label>
                <select
                  id="uidai-qr-select"
                  value={qrResultSelection}
                  disabled={isReviewing}
                  onChange={(e) => setQrResultSelection(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
                >
                  <option value="Pending">Pending</option>
                  <option value="Verified">Verified</option>
                  <option value="Failed">Failed</option>
                </select>
              </div>

              <div>
                <label htmlFor="aadhaar-review-remarks" className={APP_UI.modalLabel}>
                  Notes {qrResultSelection === 'Failed' ? <span className="text-[#6B7280]">*</span> : '(Optional)'}
                </label>
                <textarea
                  id="aadhaar-review-remarks"
                  rows={2}
                  value={remarks}
                  disabled={isReviewing}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Enter verification notes..."
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
                />
              </div>
            </>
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
                  : reviewModal.action === 'record_qr'
                    ? 'Save QR Result'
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
