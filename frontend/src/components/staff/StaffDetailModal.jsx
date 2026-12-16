import { useEffect, useState } from 'react'
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Power,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  getStaffDetails,
  resetStaffCredentials,
} from '../../services/staffService'
import { formatLoanDateTime as formatDateTime } from '../../utils/loanFormat'
import { AppErrorState, AppLoadingState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

export default function StaffDetailModal({
  isOpen,
  staffId,
  currentUserId,
  onClose,
  onEdit,
  onToggleStatus,
}) {
  const [detail, setDetail] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [confirmToggle, setConfirmToggle] = useState(false)
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false)
  const [resettingMode, setResettingMode] = useState('') // '' | 'temporary' | 'reset'
  const [oneTimeCredential, setOneTimeCredential] = useState(null)
  const [copiedOneTime, setCopiedOneTime] = useState(false)
  const [showStoredPassword, setShowStoredPassword] = useState(false)
  const [copiedStoredPassword, setCopiedStoredPassword] = useState(false)
  const [actionError, setActionError] = useState('')
  const [credentialError, setCredentialError] = useState('')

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
        setResettingMode('')
        setOneTimeCredential(null)
        setCopiedOneTime(false)
        setShowStoredPassword(false)
        setCopiedStoredPassword(false)
        setActionError('')
        setCredentialError('')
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

  if (!isOpen) return null

  const staff = detail?.staff
  const modules = detail?.modules || []
  const permissions = detail?.permissions || []
  const actorPermissions = detail?.actorPermissions || {}
  const credentialAccess = detail?.credentialAccess || {}

  const isPermanentAdmin = Boolean(staff?.isPermanentAdmin)
  const isSelf = Number(staff?.id) === Number(currentUserId)
  const isActive = staff?.status === 'Active'
  const nextStatus = isActive ? 'Inactive' : 'Active'

  const canEdit = Boolean(actorPermissions.canEdit) && !isPermanentAdmin
  const canManageCredentials =
    Boolean(actorPermissions.canManageCredentials) && !isPermanentAdmin
  const canToggleStatus =
    Boolean(actorPermissions.canToggleStatus) &&
    !isPermanentAdmin &&
    !(isSelf && isActive)

  const busy = isUpdatingStatus || Boolean(resettingMode)
  const storedTestingPassword =
    credentialAccess.revealEnabled && credentialAccess.testingPassword
      ? credentialAccess.testingPassword
      : null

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
    if (!staff || busy) return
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

  const handleCredentialAction = async (mode) => {
    if (!staff || busy) return
    const actionMode = mode === 'temporary' ? 'temporary' : 'reset'
    setResettingMode(actionMode)
    setConfirmToggle(false)
    setCredentialError('')
    setActionError('')
    try {
      const response = await resetStaffCredentials(staff.id, actionMode)
      if (!response?.temporaryPassword) {
        throw new Error('Server did not return a generated temporary password.')
      }
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              staff: response.staff || prev.staff,
              credentialAccess:
                response.credentialAccess || prev.credentialAccess,
            }
          : prev,
      )
      setShowStoredPassword(false)
      setCopiedStoredPassword(false)
      setOneTimeCredential({
        username: response.staff?.username || staff.username,
        staffCode: response.staff?.staffCode || staff.staffCode,
        temporaryPassword: response.temporaryPassword,
        mode: actionMode,
      })
      setCopiedOneTime(false)
    } catch (error) {
      setCredentialError(
        extractApiError(error, 'Failed to reset staff login credentials.'),
      )
    } finally {
      setResettingMode('')
    }
  }

  const handleCopyStoredPassword = async () => {
    if (!storedTestingPassword) return
    try {
      await navigator.clipboard.writeText(storedTestingPassword)
      setCopiedStoredPassword(true)
      window.setTimeout(() => setCopiedStoredPassword(false), 2000)
    } catch {
      setCredentialError(
        'Unable to copy password automatically. Copy the displayed password manually.',
      )
    }
  }

  const handleCopyOneTimePassword = async () => {
    if (!oneTimeCredential?.temporaryPassword) return
    try {
      await navigator.clipboard.writeText(oneTimeCredential.temporaryPassword)
      setCopiedOneTime(true)
      window.setTimeout(() => setCopiedOneTime(false), 2000)
    } catch {
      setCredentialError(
        'Unable to copy automatically. Select and copy the temporary password manually.',
      )
    }
  }

  const closeOneTimeModal = () => {
    setOneTimeCredential(null)
    setCopiedOneTime(false)
  }

  return (
    <>
      <ModalShell
        isOpen={isOpen}
        title="Staff Details"
        size="lg"
        disabled={busy}
        onClose={() => {
          setOneTimeCredential(null)
          onClose()
        }}
      >
        <div className="flex flex-col gap-5">
          {isLoading ? (
            <AppLoadingState message="Loading staff details..." />
          ) : loadError ? (
            <AppErrorState message={loadError} onRetry={onClose} retryLabel="Close" />
          ) : staff ? (
            <>
              {actionError ? (
                <StatusBanner
                  tone="error"
                  title="Action failed"
                  message={actionError}
                />
              ) : null}

              {confirmToggle ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#111111] bg-[#FAFAFA] p-4">
                  <div>
                    <p className="text-xs font-semibold text-[#111111]">
                      {nextStatus === 'Inactive'
                        ? `Deactivate "${staff.fullName}"?`
                        : `Activate "${staff.fullName}"?`}
                    </p>
                    <p className="mt-0.5 text-xs text-[#4B5563]">
                      {nextStatus === 'Inactive'
                        ? 'This staff member will immediately lose access to the system.'
                        : 'This staff member will regain access with their assigned role.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmToggle(false)}
                      className={APP_UI.rowBtn}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy}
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

              {/* Login Credentials */}
              <section className={APP_UI.modalSection}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <KeyRound
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                      LOGIN CREDENTIALS
                    </h3>
                  </div>

                  {canManageCredentials ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCredentialAction('temporary')}
                        className={APP_UI.rowBtn}
                      >
                        {resettingMode === 'temporary' ? (
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {resettingMode === 'temporary'
                            ? 'Generating...'
                            : 'Generate Temporary Password'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCredentialAction('reset')}
                        className={APP_UI.rowBtn}
                      >
                        {resettingMode === 'reset' ? (
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {resettingMode === 'reset'
                            ? 'Resetting...'
                            : 'Reset Password'}
                        </span>
                      </button>
                    </div>
                  ) : null}
                </div>

                {credentialError ? (
                  <div className="mb-3">
                    <StatusBanner
                      tone="error"
                      title="Credential request failed"
                      message={credentialError}
                    />
                  </div>
                ) : null}

                <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <dt className="text-xs text-[#6B7280]">Staff ID</dt>
                    <dd className="mt-1 font-mono text-sm font-medium text-[#111111]">
                      {staff.staffCode}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6B7280]">Username</dt>
                    <dd className="mt-1 font-mono text-sm font-medium text-[#111111]">
                      {staff.username}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6B7280]">
                      Login Account Status
                    </dt>
                    <dd className="mt-1 text-sm font-medium text-[#111111]">
                      {staff.status}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6B7280]">Password Status</dt>
                    <dd className="mt-1">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          staff.passwordStatus === 'Set'
                            ? 'bg-[#111111] text-white'
                            : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
                        }`}
                      >
                        {staff.passwordStatus || 'Not Set'}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6B7280]">
                      Force Password Change Status
                    </dt>
                    <dd className="mt-1 text-sm text-[#111111]">
                      {staff.forcePasswordChange
                        ? 'Required on Next Login'
                        : 'Not Required'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#6B7280]">
                      Last Password Reset Date
                    </dt>
                    <dd className="mt-1 text-sm text-[#4B5563]">
                      {staff.lastPasswordResetAt
                        ? formatDateTime(staff.lastPasswordResetAt)
                        : '—'}
                    </dd>
                  </div>

                  {/* Testing Password Field (non-production & Admin only) */}
                  <div className="sm:col-span-2 lg:col-span-3">
                    <dt className="text-xs text-[#6B7280]">Password</dt>
                    <dd className="mt-1.5">
                      {storedTestingPassword ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2">
                          <span
                            data-testid="staff-stored-password"
                            className="font-mono text-sm font-medium tracking-wide text-[#111111]"
                          >
                            {showStoredPassword
                              ? storedTestingPassword
                              : '••••••••••••'}
                          </span>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setShowStoredPassword((prev) => !prev)
                              }
                              aria-label={
                                showStoredPassword
                                  ? 'Hide password'
                                  : 'Show password'
                              }
                              className={APP_UI.rowBtn}
                            >
                              {showStoredPassword ? (
                                <EyeOff
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Eye
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              <span>
                                {showStoredPassword ? 'Hide' : 'Show'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={handleCopyStoredPassword}
                              className={APP_UI.rowBtnPrimary}
                            >
                              {copiedStoredPassword ? (
                                <Check
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Copy
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              <span>
                                {copiedStoredPassword
                                  ? 'Copied'
                                  : 'Copy Password'}
                              </span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 text-xs text-[#4B5563]">
                          {isPermanentAdmin
                            ? 'Protected Admin credentials cannot be revealed.'
                            : credentialAccess.unavailableReason ||
                              'Password display is unavailable.'}
                        </p>
                      )}
                    </dd>
                  </div>
                </dl>
              </section>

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
                  <span className="rounded-full border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-0.5 text-[11px] font-medium text-[#4B5563]">
                    Read-only
                  </span>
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
                          <span className="text-xs text-[#9CA3AF]">
                            No access
                          </span>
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
                    disabled={busy}
                    onClick={() => {
                      setCredentialError('')
                      setConfirmToggle(true)
                    }}
                    className={APP_UI.btnSecondary}
                  >
                    <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isActive ? 'Deactivate' : 'Activate'}</span>
                  </button>
                ) : null}

                {canEdit ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onEdit(staff)}
                    className={APP_UI.btnSecondary}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setOneTimeCredential(null)
                    onClose()
                  }}
                  className={APP_UI.btnPrimary}
                >
                  Close
                </button>
              </div>
            </>
          ) : null}
        </div>
      </ModalShell>

      {/* One-Time Temporary Password Confirmation Modal */}
      {oneTimeCredential ? (
        <ModalShell
          isOpen
          title={
            oneTimeCredential.mode === 'temporary'
              ? 'Temporary Password Generated'
              : 'Password Reset Complete'
          }
          size="sm"
          onClose={closeOneTimeModal}
        >
          <div className={APP_UI.modalFormCompact}>
            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 text-xs leading-relaxed text-[#4B5563]">
              Share this temporary password securely with{' '}
              <span className="font-semibold text-[#111111]">
                {oneTimeCredential.staffCode}
              </span>{' '}
              (<span className="font-mono">{oneTimeCredential.username}</span>).
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-[#111111] bg-white px-3.5 py-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                  Temporary Password
                </p>
                <p className="mt-0.5 truncate font-mono text-base font-semibold text-[#111111]">
                  {oneTimeCredential.temporaryPassword}
                </p>
              </div>

              <button
                type="button"
                onClick={handleCopyOneTimePassword}
                className={APP_UI.rowBtnPrimary}
              >
                {copiedOneTime ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedOneTime ? 'Copied' : 'Copy Password'}</span>
              </button>
            </div>

            <div className={APP_UI.modalFooter}>
              <button
                type="button"
                onClick={closeOneTimeModal}
                className={APP_UI.btnPrimary}
              >
                Done
              </button>
            </div>
          </div>
        </ModalShell>
      ) : null}
    </>
  )
}
