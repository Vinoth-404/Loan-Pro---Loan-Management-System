import { CheckCircle2, Clock, KeyRound, RefreshCw, Send } from 'lucide-react'

/**
 * Reusable UI-only OTP verification section.
 * status: 'idle' | 'sent' | 'verified'
 */
export default function OtpVerificationSection({
  id = 'otp',
  otpValue,
  onOtpChange,
  onOtpBlur,
  otpError,
  status = 'idle',
  onSendOtp,
  onVerifyOtp,
  verifyButtonLabel = 'Verify OTP',
  targetLabel,
  feedback,
  canSendOtp = true,
  showSendAction = true,
  inputRef,
}) {
  const errorId = otpError ? `${id}-error` : undefined
  const isVerified = status === 'verified'
  const isSent = status === 'sent'

  const statusBadge = isVerified
    ? { label: 'Verified (UI Preview)', Icon: CheckCircle2 }
    : isSent
      ? { label: 'OTP Sent (UI Preview)', Icon: Clock }
      : { label: 'Not Verified', Icon: Clock }

  const BadgeIcon = statusBadge.Icon

  return (
    <fieldset className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4">
      <legend className="px-1.5 text-xs font-semibold uppercase tracking-wider text-[#4B5563]">
        OTP Verification
      </legend>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#111111]">
            <BadgeIcon className="h-3.5 w-3.5 text-[#111111]" aria-hidden="true" />
            {statusBadge.label}
          </span>

          {showSendAction ? (
            <button
              type="button"
              onClick={onSendOtp}
              disabled={!canSendOtp}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#111111] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF] disabled:hover:bg-white"
            >
              {isSent || isVerified ? (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isSent || isVerified ? 'Resend OTP' : 'Send OTP'}
            </button>
          ) : null}
        </div>

        <p className="text-xs text-[#6B7280]">
          {targetLabel
            ? `Enter the 6-digit verification code for ${targetLabel}.`
            : 'Enter the 6-digit verification code to verify your mobile number.'}
        </p>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="flex-1">
            <label htmlFor={id} className="sr-only">
              6-digit OTP code
            </label>
            <input
              ref={inputRef}
              id={id}
              name={id}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              enterKeyHint="done"
              maxLength={6}
              value={otpValue}
              onChange={(e) => {
                const numericOnly = e.target.value.replace(/\D/g, '').slice(0, 6)
                onOtpChange(numericOnly)
              }}
              onBlur={onOtpBlur}
              aria-invalid={otpError ? 'true' : undefined}
              aria-describedby={errorId}
              className={`h-11 w-full rounded-lg border bg-white px-3.5 text-base tracking-[0.2em] text-[#111111] placeholder:tracking-normal placeholder:text-[#9CA3AF] transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#111111] sm:text-sm ${
                otpError
                  ? 'border-[#111111]'
                  : 'border-[#E5E7EB] hover:border-[#9CA3AF] focus:border-[#111111]'
              }`}
            />
          </div>

          <button
            type="button"
            onClick={onVerifyOtp}
            disabled={otpValue.length !== 6}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#111111] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF] disabled:hover:bg-white"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            {verifyButtonLabel}
          </button>
        </div>

        {otpError ? (
          <p id={errorId} className="text-xs font-medium text-[#111111]">
            {otpError}
          </p>
        ) : null}

        {feedback ? (
          <p className="text-xs text-[#4B5563]" aria-live="polite">
            {feedback}
          </p>
        ) : null}
      </div>
    </fieldset>
  )
}
