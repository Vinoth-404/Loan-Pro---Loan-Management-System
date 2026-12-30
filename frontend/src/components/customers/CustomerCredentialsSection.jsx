import { useEffect, useRef, useState } from 'react'
import { Check, Copy, KeyRound, Loader2, RefreshCw } from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  generateCustomerLoginCredentials,
  getCustomerLoginCredentials,
  resetCustomerPassword,
} from '../../services/customerService'
import { formatLoanDateTime as formatDateTime } from '../../utils/loanFormat'
import { APP_UI } from '../ui/layoutTokens'
import StatusBanner from '../ui/StatusBanner'

export default function CustomerCredentialsSection({
  customer,
  canManageCredentials = false,
  canViewCredentials,
  canGenerateCredentials,
  canResetCredentials,
  disabled = false,
  onCredentialsUpdated,
}) {
  const [pendingState, setPendingState] = useState({ key: '', credentials: null })
  const [isGenerating, setIsGenerating] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [copiedField, setCopiedField] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const copyTimerRef = useRef(null)
  const loadedCredentialKeyRef = useRef('')

  const allowViewCredentials = Boolean(canViewCredentials ?? canManageCredentials)
  const allowGenerateCredentials = Boolean(
    canGenerateCredentials ?? canManageCredentials,
  )
  const allowResetCredentials = Boolean(canResetCredentials ?? canManageCredentials)
  const hasLoginCredentials = Boolean(
    customer?.hasLoginCredentials ?? customer?.hasPasswordConfigured,
  )
  const forcePasswordChange = Boolean(customer?.forcePasswordChange)
  const hasPendingTemporaryPassword = Boolean(
    customer?.hasPendingTemporaryPassword,
  )
  const targetKey =
    customer?.id && allowViewCredentials && hasPendingTemporaryPassword
      ? `${customer.id}:${customer.lastPasswordResetAt || ''}`
      : ''
  const issuedCredentials =
    targetKey && pendingState.key === targetKey ? pendingState.credentials : null
  const isLoadingPending = Boolean(
    targetKey && pendingState.key !== targetKey && !errorMessage,
  )

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!targetKey || !customer?.id || loadedCredentialKeyRef.current === targetKey) {
      return undefined
    }

    const controller = new AbortController()

    getCustomerLoginCredentials(customer.id, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return
        loadedCredentialKeyRef.current = targetKey
        setErrorMessage('')
        setPendingState({
          key: targetKey,
          credentials:
            res?.hasPendingPassword && res?.loginCredentials
              ? res.loginCredentials
              : null,
        })
      })
      .catch((error) => {
        if (controller.signal.aborted || error?.name === 'CanceledError') return
        setErrorMessage(
          extractApiError(error, 'Failed to load pending temporary password.'),
        )
      })

    return () => controller.abort()
  }, [customer?.id, targetKey])

  if (!customer) return null

  const displayUsername =
    issuedCredentials?.username || customer.username || customer.mobileNumber || ''

  const handleCopy = async (field, value) => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(String(value))
      setCopiedField(field)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopiedField(''), 2000)
    } catch {
      setErrorMessage(
        'Unable to copy automatically. Please copy the value manually.',
      )
    }
  }

  const handleGenerateCredentials = async () => {
    if (!customer.id || isGenerating || isResetting) return
    setIsGenerating(true)
    setErrorMessage('')
    setCopiedField('')
    try {
      const res = await generateCustomerLoginCredentials(customer.id)
      const nextKey = `${customer.id}:${res.customer?.lastPasswordResetAt || ''}`
      if (res?.loginCredentials) {
        loadedCredentialKeyRef.current = nextKey
        setPendingState({ key: nextKey, credentials: res.loginCredentials })
      }
      if (res?.customer) {
        onCredentialsUpdated?.(res.customer)
      }
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Failed to generate customer login credentials.'),
      )
    } finally {
      setIsGenerating(false)
    }
  }

  const handleConfirmReset = async () => {
    if (!customer.id || isResetting || isGenerating) return
    setIsResetting(true)
    setErrorMessage('')
    setCopiedField('')
    try {
      const res = await resetCustomerPassword(customer.id)
      const nextKey = `${customer.id}:${res.customer?.lastPasswordResetAt || ''}`
      if (res?.loginCredentials) {
        loadedCredentialKeyRef.current = nextKey
        setPendingState({ key: nextKey, credentials: res.loginCredentials })
      }
      if (res?.customer) {
        onCredentialsUpdated?.(res.customer)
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

  const showActions =
    (!hasLoginCredentials && allowGenerateCredentials) ||
    (hasLoginCredentials && allowResetCredentials)

  return (
    <section className={APP_UI.detailSectionCard}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#111111]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#111111]">
            Login Credentials
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              hasLoginCredentials
                ? 'border border-[#E5E7EB] bg-[#FAFAFA] text-[#111111]'
                : 'border border-[#111111] bg-white text-[#111111]'
            }`}
          >
            {hasLoginCredentials ? 'Password Configured' : 'Password Not Configured'}
          </span>

          {hasLoginCredentials && forcePasswordChange ? (
            <span className="inline-flex items-center rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-medium text-white">
              Password Change Required
            </span>
          ) : null}
        </div>
      </div>

      {errorMessage ? (
        <div className="mt-3">
          <StatusBanner tone="error" message={errorMessage} />
        </div>
      ) : null}

      <div className="mt-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2.5">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Login Username (Registered Mobile)
            </p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-[#111111]">
              {displayUsername || '—'}
            </p>
          </div>
          {displayUsername ? (
            <button
              type="button"
              onClick={() => handleCopy('username', displayUsername)}
              className={APP_UI.rowBtn}
            >
              {copiedField === 'username' ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Username</span>
                </>
              )}
            </button>
          ) : null}
        </div>

        {isLoadingPending ? (
          <div className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2.5 text-xs text-[#4B5563]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>Loading pending temporary password...</span>
          </div>
        ) : issuedCredentials?.temporaryPassword ? (
          <div className="rounded-lg border border-[#111111] bg-[#FAFAFA] p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Pending Temporary Password
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <code className="select-all rounded-md border border-[#E5E7EB] bg-white px-3 py-1.5 font-mono text-sm font-semibold tracking-wide text-[#111111]">
                {issuedCredentials.temporaryPassword}
              </code>
              <button
                type="button"
                onClick={() =>
                  handleCopy('password', issuedCredentials.temporaryPassword)
                }
                className={APP_UI.rowBtn}
              >
                {copiedField === 'password' ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy Temporary Password</span>
                  </>
                )}
              </button>
            </div>
            <p className="mt-2 text-xs text-[#4B5563]">
              Share this temporary password securely. The customer can sign in directly and update their password anytime from Profile &amp; Security.
            </p>
          </div>
        ) : (
          <p className="text-xs text-[#4B5563]">
            {hasLoginCredentials
              ? forcePasswordChange
                ? 'Customer must change their temporary password on first login.'
                : 'Login password is configured and securely hashed. Existing passwords cannot be viewed.'
              : 'No login password is configured yet for this customer.'}
          </p>
        )}

        {customer.lastPasswordResetAt ? (
          <p className="text-[11px] text-[#6B7280]">
            Last password reset: {formatDateTime(customer.lastPasswordResetAt)}
          </p>
        ) : null}

        {showActions ? (
          <div className="border-t border-[#E5E7EB] pt-3">
            {!hasLoginCredentials ? (
              <button
                type="button"
                disabled={disabled || isGenerating || isResetting}
                onClick={handleGenerateCredentials}
                className={APP_UI.btnPrimary}
              >
                {isGenerating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {isGenerating ? 'Generating...' : 'Generate Login Credentials'}
                </span>
              </button>
            ) : confirmReset ? (
              <div className="flex flex-col gap-3 rounded-lg border border-[#111111] bg-[#FAFAFA] p-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-[#111111]">
                  Generate a new temporary password for {customer.fullName}? Active sessions will be signed out immediately, and the customer can sign in directly with the new temporary password.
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
                disabled={disabled || isGenerating || isResetting}
                onClick={() => setConfirmReset(true)}
                className={APP_UI.rowBtn}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Generate New Temporary Password</span>
              </button>
            )}
          </div>
        ) : null}
      </div>
    </section>
  )
}
