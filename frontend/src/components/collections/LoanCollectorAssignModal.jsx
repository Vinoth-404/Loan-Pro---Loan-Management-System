import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { extractApiError } from '../../services/api'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

export default function LoanCollectorAssignModal({
  isOpen,
  loanItem,
  staffUsers = [],
  onClose,
  onAssign,
}) {
  const [collectorId, setCollectorId] = useState(() =>
    loanItem?.assignedCollectorId ? String(loanItem.assignedCollectorId) : '',
  )
  const [reason, setReason] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  if (!isOpen || !loanItem) return null

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    if (!collectorId) {
      setErrorMessage('Select an active staff collector.')
      return
    }

    setErrorMessage('')
    setIsSaving(true)
    try {
      await onAssign(loanItem.loanId, {
        collectorId: Number(collectorId),
        reason: reason.trim(),
      })
      onClose()
    } catch (error) {
      setErrorMessage(extractApiError(error, 'Unable to assign collector.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title={`Assign Collector — ${loanItem.loanCode}`}
      size="sm"
      disabled={isSaving}
      onClose={onClose}
    >
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4 p-6">
        {errorMessage ? (
          <StatusBanner tone="error" message={errorMessage} />
        ) : null}

        <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2.5 text-xs">
          <p className="font-semibold text-[#111111]">{loanItem.customerName}</p>
          <p className="mt-0.5 text-[#6B7280]">{loanItem.customerMobile}</p>
        </div>

        <div>
          <label
            htmlFor="loan-collector-select"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Assigned Collector *
          </label>
          <select
            id="loan-collector-select"
            value={collectorId}
            disabled={isSaving || staffUsers.length === 0}
            onChange={(e) => {
              setCollectorId(e.target.value)
              if (errorMessage) setErrorMessage('')
            }}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value="">Select staff member</option>
            {staffUsers.map((staff) => (
              <option key={staff.id} value={staff.id}>
                {staff.fullName} ({staff.role} · @{staff.username})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="loan-collector-reason"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Reason
          </label>
          <input
            id="loan-collector-reason"
            type="text"
            maxLength={255}
            value={reason}
            disabled={isSaving}
            onChange={(e) => setReason(e.target.value)}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving || staffUsers.length === 0}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {isSaving ? 'Saving...' : 'Save Assignment'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
