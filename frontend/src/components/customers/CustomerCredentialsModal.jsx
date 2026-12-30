import { useEffect, useRef, useState } from 'react'
import { Check, Copy, KeyRound } from 'lucide-react'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

export default function CustomerCredentialsModal({
  isOpen,
  customer,
  loginCredentials,
  onClose,
}) {
  const [copiedField, setCopiedField] = useState('')
  const [copyError, setCopyError] = useState('')
  const timerRef = useRef(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  if (!isOpen || !customer || !loginCredentials) return null

  const handleCopy = async (field, value) => {
    if (!value) return
    setCopyError('')
    try {
      await navigator.clipboard.writeText(String(value))
      setCopiedField(field)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopiedField(''), 2000)
    } catch {
      setCopyError('Unable to copy automatically. Please copy manually.')
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Customer Login Credentials"
      size="md"
      onClose={onClose}
    >
      <div className={APP_UI.modalFormBody}>
        <StatusBanner
          tone="info"
          title={`${customer.fullName} (${customer.customerCode})`}
          message="These temporary login credentials are shown only once. Share them securely with the customer to sign in to the Customer Portal."
        />

        {copyError ? <StatusBanner tone="error" message={copyError} /> : null}

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                Username (Registered Mobile Number)
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-[#111111]">
                {loginCredentials.username}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('username', loginCredentials.username)}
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
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#111111] bg-[#FAFAFA] px-4 py-3">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                Temporary Password
              </p>
              <p className="mt-1 font-mono text-sm font-semibold tracking-wide text-[#111111]">
                {loginCredentials.temporaryPassword}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                handleCopy('password', loginCredentials.temporaryPassword)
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
        </div>

        <div className="flex items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] px-3.5 py-2.5 text-xs text-[#4B5563]">
          <span className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-[#111111]" aria-hidden="true" />
            <span>
              Customer signs in using mobile number + temporary password directly into the Customer Portal and can update their password anytime from Profile &amp; Security.
            </span>
          </span>
        </div>

        <div className={APP_UI.modalFooter}>
          <button
            type="button"
            onClick={onClose}
            className={APP_UI.btnPrimary}
          >
            Done
          </button>
        </div>
      </div>
    </ModalShell>
  )
}
