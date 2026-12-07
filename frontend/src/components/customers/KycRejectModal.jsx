import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { extractApiError } from '../../services/api'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

export default function KycRejectModal({
  isOpen,
  documentItem,
  onClose,
  onReject,
}) {
  const reasonRef = useRef(null)

  const [reason, setReason] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => reasonRef.current?.focus())
    }
  }, [isOpen])

  if (!isOpen || !documentItem) return null

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return
    const trimmed = reason.trim()
    if (trimmed.length < 3) {
      setErrorMessage('Please enter a clear rejection reason (min 3 characters).')
      return
    }

    setIsSubmitting(true)
    setErrorMessage('')
    try {
      await onReject(documentItem.id, trimmed)
      onClose()
    } catch (error) {
      setErrorMessage(extractApiError(error, 'Failed to reject document.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Reject KYC Document"
      subtitle={`${documentItem.documentTypeName} — ${documentItem.fileName}`}
      size="sm"
      disabled={isSubmitting}
      closeLabel="Close reject dialog"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 p-6">
        {errorMessage ? (
          <StatusBanner tone="error" message={errorMessage} />
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="kyc-rejection-reason"
            className="text-xs font-medium text-[#111111]"
          >
            Rejection Reason <span aria-hidden="true">*</span>
          </label>
          <textarea
            ref={reasonRef}
            id="kyc-rejection-reason"
            rows={3}
            value={reason}
            disabled={isSubmitting}
            maxLength={500}
            onChange={(e) => {
              setReason(e.target.value)
              if (errorMessage) setErrorMessage('')
            }}
            className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="inline-flex h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {isSubmitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            Confirm Rejection
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
