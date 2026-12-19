import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import { APP_UI } from '../ui/layoutTokens'

export default function CompanyConfirmModal({
  isOpen,
  title,
  description,
  confirmLabel = 'Confirm',
  showReasonInput = false,
  reasonLabel = 'Reason (optional)',
  onConfirm,
  onClose,
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleConfirm = async () => {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      await onConfirm(reason.trim())
      onClose()
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Unable to complete this action.'
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title={title}
      size="sm"
      disabled={isSubmitting}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 p-6">
        {error ? (
          <StatusBanner tone="error" title="Action failed" message={error} />
        ) : null}

        <p className="text-sm leading-relaxed text-[#4B5563]">{description}</p>

        {showReasonInput ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="sa-action-reason"
              className="text-xs font-medium text-[#111111]"
            >
              {reasonLabel}
            </label>
            <textarea
              id="sa-action-reason"
              rows={2}
              maxLength={255}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional note for platform audit history..."
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
            />
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className={APP_UI.btnSecondary}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isSubmitting}
            className={APP_UI.btnPrimary}
          >
            {isSubmitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {isSubmitting ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </ModalShell>
  )
}
