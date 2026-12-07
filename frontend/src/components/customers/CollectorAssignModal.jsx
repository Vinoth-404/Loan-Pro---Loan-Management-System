import { useState } from 'react'
import { Loader2, UserCheck } from 'lucide-react'
import { extractApiError } from '../../services/api'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

export default function CollectorAssignModal({
  isOpen,
  customer,
  collectors,
  onClose,
  onAssign,
}) {
  const [collectorId, setCollectorId] = useState(
    () => (customer?.assignedCollectorId ? String(customer.assignedCollectorId) : ''),
  )
  const [reason, setReason] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  if (!isOpen || !customer) return null

  const isReassign = Boolean(customer.assignedCollectorId)
  const isRemoving = isReassign && !collectorId

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSaving) return
    if (!isReassign && !collectorId) {
      setErrorMessage('Please select an active Collector.')
      return
    }

    setIsSaving(true)
    setErrorMessage('')
    try {
      await onAssign({
        collectorId: collectorId ? Number(collectorId) : null,
        reason: reason.trim(),
      })
      onClose()
    } catch (error) {
      setErrorMessage(extractApiError(error, 'Failed to update collector assignment.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title={isReassign ? 'Reassign Collector' : 'Assign Collector'}
      subtitle={`${customer.fullName} (${customer.customerCode})`}
      size="sm"
      disabled={isSaving}
      closeLabel="Close collector modal"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 p-6">
        {errorMessage ? (
          <StatusBanner tone="error" message={errorMessage} />
        ) : null}

        {collectors.length === 0 ? (
          <StatusBanner
            tone="info"
            title="No Active Collectors"
            message="Create or activate a Collector account before assigning customers."
          />
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="assign-collector-select"
            className="text-xs font-medium text-[#111111]"
          >
            Assigned Collector
          </label>
          <select
            id="assign-collector-select"
            value={collectorId}
            onChange={(e) => {
              setCollectorId(e.target.value)
              if (errorMessage) setErrorMessage('')
            }}
            disabled={isSaving || (!isReassign && collectors.length === 0)}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value="">Unassigned</option>
            {isReassign &&
            !collectors.some(
              (c) => String(c.id) === String(customer.assignedCollectorId),
            ) ? (
              <option value={String(customer.assignedCollectorId)} disabled>
                {customer.assignedCollectorName} (Inactive)
              </option>
            ) : null}
            {collectors.map((col) => (
              <option key={col.id} value={String(col.id)}>
                {col.fullName} (@{col.username} · {col.mobileNumber})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="assign-collector-reason"
            className="text-xs font-medium text-[#111111]"
          >
            Assignment Reason
          </label>
          <input
            id="assign-collector-reason"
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
            onClick={onClose}
            disabled={isSaving}
            className="inline-flex h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={
              isSaving ||
              (!isReassign && collectors.length === 0) ||
              (!isRemoving &&
                collectorId === String(customer.assignedCollectorId || ''))
            }
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isRemoving
              ? 'Remove Assignment'
              : isReassign
                ? 'Reassign Collector'
                : 'Assign Collector'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
