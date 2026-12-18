import { useEffect, useRef, useState } from 'react'
import { Check, Copy, KeyRound, Loader2, RefreshCw } from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  ensureStaffTemporaryPassword,
  resetStaffTemporaryPassword,
} from '../../services/staffService'
import { formatLoanDateTime as formatDateTime } from '../../utils/loanFormat'
import { APP_UI } from '../ui/layoutTokens'
import StatusBanner from '../ui/StatusBanner'

export default function StaffPasswordSection({
  staff,
  canManagePassword = false,
  disabled = false,
  onStaffUpdated,
}) {
  const [generatedPassword, setGeneratedPassword] = useState('')
  const [isProvisioning, setIsProvisioning] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [copied, setCopied] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const provisionedForStaffRef = useRef(null)
  const copyTimerRef = useRef(null)

  const staffId = staff?.id
  const hasPasswordConfigured = Boolean(staff?.hasPasswordConfigured)
  const forcePasswordChange = Boolean(staff?.forcePasswordChange)
  const isPermanentAdmin = Boolean(staff?.isPermanentAdmin)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (
      !canManagePassword ||
      !staffId ||
      isPermanentAdmin ||
      hasPasswordConfigured
    ) {
      return undefined
    }
    if (provisionedForStaffRef.current === staffId) {
      return undefined
    }
    provisionedForStaffRef.current = staffId

    let active = true
    Promise.resolve()
      .then(() => {
        if (!active) return null
        setIsProvisioning(true)
        setErrorMessage('')
        return ensureStaffTemporaryPassword(staffId)
      })
      .then((res) => {
        if (!active || !res) return
        if (res.generated && res.temporaryPassword) {
          setGeneratedPassword(res.temporaryPassword)
        }
        if (res.staff) {
          onStaffUpdated?.(res.staff)
        }
      })
      .catch((error) => {
        if (!active) return
        setErrorMessage(
          extractApiError(error, 'Failed to generate initial temporary password.'),
        )
      })
      .finally(() => {
        if (active) setIsProvisioning(false)
      })

    return () => {
      active = false
    }
  }, [
    canManagePassword,
    staffId,
    isPermanentAdmin,
    hasPasswordConfigured,
    onStaffUpdated,
  ])

  if (!staff) return null

  const handleCopyPassword = async () => {
    if (!generatedPassword) return
    try {
      await navigator.clipboard.writeText(generatedPassword)
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      setErrorMessage('Unable to copy automatically. Please copy the password manually.')
    }
  }

  const handleConfirmReset = async () => {
    if (!staffId || isResetting || isProvisioning) return
    setIsResetting(true)
    setErrorMessage('')
    setCopied(false)
    try {
      const res = await resetStaffTemporaryPassword(staffId)
      if (res?.temporaryPassword) {
        setGeneratedPassword(res.temporaryPassword)
      }
      if (res?.staff) {
        onStaffUpdated?.(res.staff)
      }
      setConfirmReset(false)
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Failed to generate a new temporary password.'),
      )
    } finally {
      setIsResetting(false)
    }
  }

  return (
    <section className={APP_UI.modalSection}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#111111]" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Password Management
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              hasPasswordConfigured
                ? 'border border-[#E5E7EB] bg-[#FAFAFA] text-[#111111]'
                : 'border border-[#111111] bg-white text-[#111111]'
            }`}
          >
            {hasPasswordConfigured
              ? 'Password Configured'
              : 'Password Not Configured'}
          </span>

          {hasPasswordConfigured && forcePasswordChange ? (
            <span className="inline-flex items-center rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-medium text-white">
              Password Change Required
            </span>
          ) : null}
        </div>
      </div>

      {errorMessage ? (
        <div className="mb-3">
          <StatusBanner tone="error" message={errorMessage} />
        </div>
      ) : null}

      {isProvisioning ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-3 text-xs text-[#4B5563]"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#111111]" aria-hidden="true" />
          <span>Generating initial temporary password...</span>
        </div>
      ) : null}

      {generatedPassword ? (
        <div className="mb-3 rounded-lg border border-[#111111] bg-[#FAFAFA] p-3.5">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
            Generated Temporary Password (Shown Once)
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <code className="select-all rounded-md border border-[#E5E7EB] bg-white px-3 py-1.5 font-mono text-sm font-semibold tracking-wide text-[#111111]">
              {generatedPassword}
            </code>
            <button
              type="button"
              onClick={handleCopyPassword}
              className={APP_UI.rowBtn}
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Password</span>
                </>
              )}
            </button>
          </div>
          <p className="mt-2 text-xs text-[#4B5563]">
            Staff must change the temporary password after their next login.
          </p>
        </div>
      ) : (
        <p className="text-xs text-[#4B5563]">
          {hasPasswordConfigured
            ? forcePasswordChange
              ? 'Staff must change the temporary password after their next login.'
              : 'Password is set and securely hashed. Existing passwords cannot be viewed.'
            : 'No login password has been configured yet for this account.'}
        </p>
      )}

      {staff.lastPasswordResetAt ? (
        <p className="mt-2 text-[11px] text-[#6B7280]">
          Last password reset: {formatDateTime(staff.lastPasswordResetAt)}
        </p>
      ) : null}

      {canManagePassword && !isPermanentAdmin && hasPasswordConfigured ? (
        <div className="mt-3 border-t border-[#E5E7EB] pt-3">
          {confirmReset ? (
            <div className="flex flex-col gap-3 rounded-lg border border-[#111111] bg-[#FAFAFA] p-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-[#111111]">
                Generate a new temporary password for {staff.fullName}? Active sessions will be signed out immediately, and staff must change the temporary password after their next login.
              </p>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={disabled || isResetting}
                  onClick={() => setConfirmReset(false)}
                  className={APP_UI.rowBtn}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={disabled || isResetting}
                  onClick={handleConfirmReset}
                  className={APP_UI.rowBtnPrimary}
                >
                  {isResetting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  <span>Confirm Generate</span>
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={disabled || isProvisioning || isResetting}
              onClick={() => setConfirmReset(true)}
              className={APP_UI.rowBtn}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Generate New Temporary Password</span>
            </button>
          )}
        </div>
      ) : null}
    </section>
  )
}
