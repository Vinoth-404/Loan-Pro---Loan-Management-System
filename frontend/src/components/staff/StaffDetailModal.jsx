import { useCallback, useEffect, useState } from 'react'
import { Loader2, Lock, Pencil, Power, ShieldCheck } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { extractApiError } from '../../services/api'
import { getStaffDetails } from '../../services/staffService'
import { AppErrorState, AppLoadingState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import { formatLoanDateTime as formatDateTime } from '../../utils/loanFormat'
import StaffPasswordSection from './StaffPasswordSection'

export default function StaffDetailModal({
  isOpen,
  staffId,
  currentUserId,
  onClose,
  onEdit,
  onToggleStatus,
  onStaffUpdated,
}) {
  const { user } = useAuth()
  const isAdmin = user?.role === 'Admin'
  const [detail, setDetail] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [confirmToggle, setConfirmToggle] = useState(false)
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    if (!isOpen || !staffId) return undefined

    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (!active) return
        setIsLoading(true)
        setLoadError('')
        setConfirmToggle(false)
        setActionError('')
        return getStaffDetails(staffId, controller.signal)
      })
      .then((data) => {
        if (!active || !data) return
        setDetail(data)
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setLoadError(extractApiError(error, 'Failed to load staff details.'))
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [isOpen, staffId])

  const handleStaffUpdated = useCallback(
    (updatedStaff) => {
      if (!updatedStaff) return
      setDetail((prev) =>
        prev ? { ...prev, staff: updatedStaff } : prev,
      )
      onStaffUpdated?.(updatedStaff)
    },
    [onStaffUpdated],
  )

  if (!isOpen) return null

  const staff = detail?.staff
  const modules = detail?.modules || []
  const permissions = detail?.permissions || []
  const actorPermissions = detail?.actorPermissions || {}

  const isPermanentAdmin = Boolean(staff?.isPermanentAdmin)
  const isSelf = Number(staff?.id) === Number(currentUserId)
  const isActive = staff?.status === 'Active'
  const nextStatus = isActive ? 'Inactive' : 'Active'

  const canEdit = Boolean(actorPermissions.canEdit) && !isPermanentAdmin
  const canToggleStatus =
    Boolean(actorPermissions.canToggleStatus) &&
    !isPermanentAdmin &&
    !(isSelf && isActive)
  const canManagePassword =
    isAdmin && Boolean(actorPermissions.canManagePassword) && !isPermanentAdmin

  const permissionsByModule = modules.map((mod) => {
    const modPerms = permissions.filter((p) => p.moduleKey === mod.moduleKey)
    const granted = modPerms.filter((p) => p.isGranted)
    return {
      moduleKey: mod.moduleKey,
      moduleLabel: mod.moduleLabel,
      grantedActions: granted.map((p) => p.actionLabel),
    }
  })

  const handleConfirmToggle = async () => {
    if (!staff || isUpdatingStatus) return
    setIsUpdatingStatus(true)
    setActionError('')
    try {
      const updated = await onToggleStatus(staff, nextStatus)
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              staff: updated || { ...prev.staff, status: nextStatus },
            }
          : prev,
      )
      setConfirmToggle(false)
    } catch (error) {
      setActionError(
        extractApiError(error, 'Failed to update staff account status.'),
      )
    } finally {
      setIsUpdatingStatus(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Staff Details"
      size="lg"
      disabled={isUpdatingStatus}
      onClose={onClose}
    >
      <div className={APP_UI.modalFormBody}>
        {isLoading ? (
          <AppLoadingState message="Loading staff details..." />
        ) : loadError ? (
          <AppErrorState message={loadError} />
        ) : staff ? (
          <>
            {actionError ? (
              <StatusBanner
                tone="error"
                title="Status update failed"
                message={actionError}
              />
            ) : null}

            {confirmToggle ? (
              <div className="flex flex-col gap-3 rounded-xl border border-[#111111] bg-[#FAFAFA] p-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs font-medium text-[#111111]">
                  {nextStatus === 'Inactive'
                    ? `Deactivate ${staff.fullName} (${staff.staffCode})? This revokes active sessions and blocks sign-in.`
                    : `Activate ${staff.fullName} (${staff.staffCode}) so they can sign in again?`}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={isUpdatingStatus}
                    onClick={() => setConfirmToggle(false)}
                    className={APP_UI.rowBtn}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isUpdatingStatus}
                    onClick={handleConfirmToggle}
                    className={APP_UI.rowBtnPrimary}
                  >
                    {isUpdatingStatus ? (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : null}
                    <span>
                      {nextStatus === 'Inactive'
                        ? 'Confirm Deactivate'
                        : 'Confirm Activate'}
                    </span>
                  </button>
                </div>
              </div>
            ) : null}

            {/* Summary Strip */}
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4 sm:grid-cols-3">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                  Staff ID
                </p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#111111]">
                  {staff.staffCode}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                  Assigned Role
                </p>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="inline-flex items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-xs font-medium text-[#111111]">
                    {staff.role}
                  </span>
                  {isPermanentAdmin ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2 py-0.5 text-[10px] font-medium text-white">
                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                      Protected
                    </span>
                  ) : null}
                </div>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                  Account Status
                </p>
                <div className="mt-1">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      isActive
                        ? 'bg-[#111111] text-white'
                        : 'border border-[#E5E7EB] bg-white text-[#4B5563]'
                    }`}
                  >
                    {staff.status}
                  </span>
                </div>
              </div>
            </div>

            {/* Personal Details */}
            <section className={APP_UI.modalSection}>
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                Personal Details
              </h3>
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <dt className="text-xs text-[#6B7280]">Full Name</dt>
                  <dd className="mt-1 text-sm font-medium text-[#111111]">
                    {staff.fullName}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[#6B7280]">Username</dt>
                  <dd className="mt-1 font-mono text-sm text-[#111111]">
                    {staff.username}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[#6B7280]">Mobile Number</dt>
                  <dd className="mt-1 text-sm tabular-nums text-[#111111]">
                    {staff.mobileNumber}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[#6B7280]">Email Address</dt>
                  <dd className="mt-1 break-all text-sm text-[#111111]">
                    {staff.email || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[#6B7280]">Last Login</dt>
                  <dd className="mt-1 text-sm text-[#4B5563]">
                    {formatDateTime(staff.lastLoginAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[#6B7280]">Created Date</dt>
                  <dd className="mt-1 text-sm text-[#4B5563]">
                    {formatDateTime(staff.createdAt)}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Password Management (Admin-only controls; read-only status otherwise) */}
            {isAdmin ? (
              <StaffPasswordSection
                staff={staff}
                canManagePassword={canManagePassword}
                disabled={isUpdatingStatus}
                onStaffUpdated={handleStaffUpdated}
              />
            ) : null}

            {/* Assigned Role Permissions (Read-Only) */}
            <section className={APP_UI.modalSection}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Assigned Permissions ({staff.role})
                  </h3>
                </div>
              </div>

              <div className="divide-y divide-[#E5E7EB] rounded-lg border border-[#E5E7EB]">
                {permissionsByModule.map((mod) => (
                  <div
                    key={mod.moduleKey}
                    className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="text-xs font-medium text-[#111111]">
                      {mod.moduleLabel}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {mod.grantedActions.length > 0 ? (
                        mod.grantedActions.map((label) => (
                          <span
                            key={label}
                            className="inline-flex items-center rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 text-[11px] font-medium text-[#111111]"
                          >
                            {label}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-[#9CA3AF]">No access</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Footer */}
            <div className={APP_UI.modalFooter}>
              {canToggleStatus ? (
                <button
                  type="button"
                  disabled={isUpdatingStatus}
                  onClick={() => setConfirmToggle(true)}
                  className={APP_UI.btnSecondary}
                >
                  <Power className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isActive ? 'Deactivate' : 'Activate'}</span>
                </button>
              ) : null}

              {canEdit ? (
                <button
                  type="button"
                  disabled={isUpdatingStatus}
                  onClick={() => onEdit(staff)}
                  className={APP_UI.btnSecondary}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit</span>
                </button>
              ) : null}

              <button
                type="button"
                disabled={isUpdatingStatus}
                onClick={onClose}
                className={APP_UI.btnPrimary}
              >
                Close
              </button>
            </div>
          </>
        ) : null}
      </div>
    </ModalShell>
  )
}
