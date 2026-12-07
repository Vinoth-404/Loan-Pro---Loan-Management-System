import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import ForgotOtpBoxes from '../components/auth/forgot-password/ForgotOtpBoxes'
import PasswordStrengthMeter from '../components/auth/forgot-password/PasswordStrengthMeter'
import FormField from '../components/ui/FormField'
import PasswordField from '../components/ui/PasswordField'
import StatusBanner from '../components/ui/StatusBanner'
import {
  detectAccountIdentifierType,
  evaluatePasswordStrength,
  validateAccountIdentifier,
  validateConfirmPassword,
} from '../utils/authValidation'

const OTP_EXPIRY_SECONDS = 120
const RESEND_COOLDOWN_SECONDS = 30
const MAX_OTP_ATTEMPTS = 5
const INITIAL_MOCK_OTP = '482910'

const STAGES = [
  { step: 1, label: 'Identify' },
  { step: 2, label: 'Verify OTP' },
  { step: 3, label: 'Reset' },
]

function formatCountdown(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function generateMockOtp(previousOtp) {
  let next = String(Math.floor(100000 + Math.random() * 900000))
  while (next === previousOtp) {
    next = String(Math.floor(100000 + Math.random() * 900000))
  }
  return next
}

export default function ForgotPasswordPage() {
  // Stage: 1 = Identify, 2 = OTP Verification, 3 = Reset Password, 4 = Success
  const [stage, setStage] = useState(1)

  // Step 1: Identify state
  const [identifier, setIdentifier] = useState('')
  const [identifierError, setIdentifierError] = useState('')
  const [identifierTouched, setIdentifierTouched] = useState(false)
  const [isIdentifying, setIsIdentifying] = useState(false)

  // Step 2: OTP state
  const [issuedForIdentifier, setIssuedForIdentifier] = useState('')
  const [mockOtp, setMockOtp] = useState(INITIAL_MOCK_OTP)
  const [otpCode, setOtpCode] = useState('')
  const [otpError, setOtpError] = useState('')
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(OTP_EXPIRY_SECONDS)
  const [resendCooldown, setResendCooldown] = useState(RESEND_COOLDOWN_SECONDS)
  const [attemptsRemaining, setAttemptsRemaining] = useState(MAX_OTP_ATTEMPTS)

  // Step 3: Reset Password state
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [newPasswordTouched, setNewPasswordTouched] = useState(false)
  const [confirmPasswordTouched, setConfirmPasswordTouched] = useState(false)
  const [isResetting, setIsResetting] = useState(false)

  const identifierInputRef = useRef(null)
  const otpFirstBoxRef = useRef(null)
  const actionTimerRef = useRef(null)

  const identifierType = detectAccountIdentifierType(identifier)
  const passwordEval = evaluatePasswordStrength(newPassword)
  const showConfirmError =
    confirmPasswordTouched ||
    (confirmPassword.length > 0 &&
      newPassword.length > 0 &&
      confirmPassword.length >= newPassword.length &&
      confirmPassword !== newPassword)
  const confirmPasswordError = showConfirmError
    ? validateConfirmPassword(newPassword, confirmPassword, 'Confirm password')
    : ''
  const newPasswordError = newPasswordTouched ? passwordEval.firstError : ''

  const isOtpExpired = otpSecondsLeft === 0
  const isOtpLockedOut = attemptsRemaining === 0
  const shouldTickTimers =
    stage === 2 && (otpSecondsLeft > 0 || resendCooldown > 0)

  // Cleanup simulated async action timers on unmount
  useEffect(() => {
    return () => {
      if (actionTimerRef.current) {
        clearTimeout(actionTimerRef.current)
      }
    }
  }, [])

  // Countdown interval for OTP expiry (2 min) and resend cooldown (30 sec)
  useEffect(() => {
    if (!shouldTickTimers) return undefined

    const intervalId = setInterval(() => {
      setOtpSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0))
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)

    return () => clearInterval(intervalId)
  }, [shouldTickTimers])

  // Move focus cleanly to first OTP box upon entering Step 2
  useEffect(() => {
    if (stage === 2) {
      otpFirstBoxRef.current?.focus()
    }
  }, [stage])

  const resetOtpSession = (targetIdentifier, useInitialCode = false) => {
    setIssuedForIdentifier(targetIdentifier)
    setMockOtp((prev) =>
      useInitialCode ? INITIAL_MOCK_OTP : generateMockOtp(prev)
    )
    setOtpCode('')
    setOtpError('')
    setOtpSecondsLeft(OTP_EXPIRY_SECONDS)
    setResendCooldown(RESEND_COOLDOWN_SECONDS)
    setAttemptsRemaining(MAX_OTP_ATTEMPTS)
  }

  const handleIdentifierChange = (event) => {
    const nextValue = event.target.value
    setIdentifier(nextValue)
    if (identifierError) {
      setIdentifierError(validateAccountIdentifier(nextValue))
    }
  }

  const handleIdentifierBlur = () => {
    const trimmed = identifier.trim()
    if (trimmed !== identifier) {
      setIdentifier(trimmed)
    }
    setIdentifierTouched(true)
    setIdentifierError(validateAccountIdentifier(trimmed))
  }

  const handleIdentifySubmit = (event) => {
    event.preventDefault()
    if (isIdentifying) return

    const trimmed = identifier.trim()
    setIdentifier(trimmed)
    setIdentifierTouched(true)

    const error = validateAccountIdentifier(trimmed)
    setIdentifierError(error)
    if (error) {
      identifierInputRef.current?.focus()
      return
    }

    setIsIdentifying(true)
    actionTimerRef.current = setTimeout(() => {
      setIsIdentifying(false)

      const canResumeExistingSession =
        issuedForIdentifier === trimmed &&
        otpSecondsLeft > 0 &&
        attemptsRemaining > 0

      if (!canResumeExistingSession) {
        resetOtpSession(trimmed, issuedForIdentifier === '')
      }

      setStage(2)
    }, 300)
  }

  const handleOtpChange = (nextCode) => {
    setOtpCode(nextCode)
    if (otpError) {
      setOtpError('')
    }
  }

  const handleResendOtp = () => {
    if (resendCooldown > 0) return
    resetOtpSession(issuedForIdentifier || identifier.trim(), false)
    otpFirstBoxRef.current?.focus()
  }

  const handleVerifyOtp = (event) => {
    event?.preventDefault()

    if (isOtpExpired) {
      setOtpError('OTP has expired. Request a new code to continue.')
      return
    }

    if (isOtpLockedOut) {
      setOtpError(
        'Maximum verification attempts (5) reached. Please resend a new OTP.'
      )
      return
    }

    if (otpCode.length !== 6) {
      setOtpError('Enter the complete 6-digit OTP code.')
      otpFirstBoxRef.current?.focus()
      return
    }

    if (otpCode !== mockOtp) {
      const nextAttempts = Math.max(0, attemptsRemaining - 1)
      setAttemptsRemaining(nextAttempts)
      if (nextAttempts === 0) {
        setOtpError(
          'Incorrect OTP. Maximum 5 attempts reached. Request a new OTP.'
        )
      } else {
        setOtpError(
          `Incorrect OTP. ${nextAttempts} ${nextAttempts === 1 ? 'attempt' : 'attempts'} remaining.`
        )
      }
      otpFirstBoxRef.current?.focus()
      return
    }

    setOtpError('')
    setStage(3)
  }

  const handleNewPasswordChange = (event) => {
    setNewPassword(event.target.value)
  }

  const handleConfirmPasswordChange = (event) => {
    setConfirmPassword(event.target.value)
  }

  const canSubmitReset =
    passwordEval.isValid &&
    confirmPassword.length > 0 &&
    newPassword === confirmPassword &&
    !isResetting

  const handleResetSubmit = (event) => {
    event.preventDefault()
    setNewPasswordTouched(true)
    setConfirmPasswordTouched(true)

    if (!canSubmitReset) return

    setIsResetting(true)
    actionTimerRef.current = setTimeout(() => {
      setIsResetting(false)
      setStage(4)
    }, 400)
  }

  const identifierHint = !identifierError
    ? identifierTouched && identifierType === 'mobile'
      ? 'Detected: 10-digit Indian mobile number.'
      : identifierTouched && identifierType === 'username'
        ? 'Detected: Username.'
        : 'Enter your username or 10-digit Indian mobile number.'
    : undefined

  const stageSubtitle =
    stage === 1
      ? 'Enter your username or registered 10-digit Indian mobile number.'
      : stage === 2
        ? 'Enter the 6-digit verification code to continue.'
        : stage === 3
          ? 'Create a strong new password for your account.'
          : 'Your frontend password reset preview is complete.'

  return (
    <AuthLayout title="Forgot password" subtitle={stageSubtitle}>
      {/* 3-Stage Stepper */}
      <nav aria-label="Password reset progress" className="mb-5">
        <ol className="grid grid-cols-3 gap-2">
          {STAGES.map(({ step, label }) => {
            const isActive = stage === step
            const isDone = stage > step

            return (
              <li
                key={step}
                aria-current={isActive ? 'step' : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                  isActive
                    ? 'border-[#111111] bg-[#111111] text-white'
                    : isDone
                      ? 'border-[#111111] bg-white text-[#111111]'
                      : 'border-[#E5E7EB] bg-white text-[#9CA3AF]'
                }`}
              >
                {isDone ? (
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <span>{step}.</span>
                )}
                <span className="truncate">{label}</span>
              </li>
            )
          })}
        </ol>
      </nav>

      {/* Stage 1: Identify Account */}
      {stage === 1 ? (
        <form
          onSubmit={handleIdentifySubmit}
          noValidate
          className="flex flex-col gap-4"
        >
          <FormField
            id="forgot-identifier"
            name="identifier"
            label="Username or Mobile Number"
            value={identifier}
            onChange={handleIdentifierChange}
            onBlur={handleIdentifierBlur}
            error={identifierError}
            hint={identifierHint}
            required
            disabled={isIdentifying}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            inputRef={identifierInputRef}
          />

          <div className="mt-1 flex flex-col gap-3">
            <button
              type="submit"
              disabled={isIdentifying}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#6B7280]"
            >
              {isIdentifying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Continuing...
                </>
              ) : (
                <>
                  Continue
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>

            <Link
              to="/"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#111111] bg-white px-4 text-sm font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Login
            </Link>
          </div>
        </form>
      ) : null}

      {/* Stage 2: OTP Verification */}
      {stage === 2 ? (
        <form
          onSubmit={handleVerifyOtp}
          noValidate
          className="flex flex-col gap-4"
        >
          {/* Preserved Identifier Summary */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-sm">
            <div className="min-w-0">
              <p className="text-xs text-[#6B7280]">
                {identifierType === 'mobile' ? 'Mobile Number' : 'Username'}
              </p>
              <p className="truncate font-medium text-[#111111]">
                {identifier}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStage(1)}
              className="shrink-0 text-xs font-medium text-[#111111] underline-offset-4 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              Change
            </button>
          </div>

          {/* Development / Test Mode Notice */}
          <div
            role="note"
            className="rounded-lg border border-dashed border-[#9CA3AF] bg-[#FAFAFA] px-3.5 py-2.5 text-xs text-[#4B5563]"
          >
            <span className="font-semibold text-[#111111]">
              Development / Test Mode (No real SMS sent):
            </span>{' '}
            Use mock OTP{' '}
            <span className="font-mono font-semibold tracking-wider text-[#111111]">
              {mockOtp}
            </span>{' '}
            to test verification.
          </div>

          {/* OTP Input Box Group & Timers */}
          <fieldset className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4">
            <legend className="px-1.5 text-xs font-semibold uppercase tracking-wider text-[#4B5563]">
              OTP Verification
            </legend>

            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#111111]">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  {isOtpExpired
                    ? 'OTP expired'
                    : `Expires in ${formatCountdown(otpSecondsLeft)}`}
                </span>

                <span className="text-[#4B5563]">
                  Attempts left:{' '}
                  <strong className="font-semibold text-[#111111]">
                    {attemptsRemaining}/{MAX_OTP_ATTEMPTS}
                  </strong>
                </span>
              </div>

              <ForgotOtpBoxes
                value={otpCode}
                onChange={handleOtpChange}
                disabled={isOtpExpired || isOtpLockedOut}
                hasError={Boolean(otpError) || isOtpExpired || isOtpLockedOut}
                describedBy="forgot-otp-status"
                firstInputRef={otpFirstBoxRef}
              />

              {/* Reserved status/error row to avoid layout shift */}
              <div
                id="forgot-otp-status"
                aria-live="polite"
                className="min-h-[20px] text-xs"
              >
                {otpError ? (
                  <p className="flex items-center gap-1.5 font-medium text-[#111111]">
                    <ShieldAlert
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{otpError}</span>
                  </p>
                ) : isOtpExpired ? (
                  <p className="flex items-center gap-1.5 font-medium text-[#111111]">
                    <ShieldAlert
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>OTP expired. Click Resend OTP for a new code.</span>
                  </p>
                ) : isOtpLockedOut ? (
                  <p className="flex items-center gap-1.5 font-medium text-[#111111]">
                    <ShieldAlert
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      Maximum attempts reached. Request a new OTP to continue.
                    </span>
                  </p>
                ) : (
                  <p className="text-[#6B7280]">
                    Enter or paste the 6-digit verification code.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#E5E7EB] pt-3">
                <span className="text-xs text-[#6B7280]">
                  Didn&apos;t receive a code?
                </span>

                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={resendCooldown > 0}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#111111] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF] disabled:hover:bg-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {resendCooldown > 0
                    ? `Resend OTP (${resendCooldown}s)`
                    : 'Resend OTP'}
                </button>
              </div>
            </div>
          </fieldset>

          <div className="mt-1 flex flex-col gap-3">
            <button
              type="submit"
              disabled={otpCode.length !== 6 || isOtpExpired || isOtpLockedOut}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#D1D5DB] disabled:text-[#6B7280]"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              Verify OTP
            </button>

            <button
              type="button"
              onClick={() => setStage(1)}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#111111] bg-white px-4 text-sm font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Identify
            </button>

            <Link
              to="/"
              className="text-center text-sm font-medium text-[#4B5563] underline-offset-4 hover:text-[#111111] hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              Back to Login
            </Link>
          </div>
        </form>
      ) : null}

      {/* Stage 3: Reset Password */}
      {stage === 3 ? (
        <form
          onSubmit={handleResetSubmit}
          noValidate
          className="flex flex-col gap-4"
        >
          <StatusBanner
            tone="info"
            title="OTP verified (Test Mode)"
            message={`Set a new password for ${identifier}.`}
          />

          <PasswordField
            id="forgot-new-password"
            name="newPassword"
            label="New Password"
            value={newPassword}
            onChange={handleNewPasswordChange}
            onBlur={() => setNewPasswordTouched(true)}
            error={newPasswordError}
            required
            disabled={isResetting}
            autoComplete="new-password"
            enterKeyHint="next"
          />

          <PasswordStrengthMeter evaluation={passwordEval} />

          <PasswordField
            id="forgot-confirm-password"
            name="confirmPassword"
            label="Confirm Password"
            value={confirmPassword}
            onChange={handleConfirmPasswordChange}
            onBlur={() => setConfirmPasswordTouched(true)}
            error={confirmPasswordError}
            required
            disabled={isResetting}
            autoComplete="new-password"
            enterKeyHint="done"
          />

          <div className="mt-1 flex flex-col gap-3">
            <button
              type="submit"
              disabled={!canSubmitReset}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#D1D5DB] disabled:text-[#6B7280]"
            >
              {isResetting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Resetting Password...
                </>
              ) : (
                <>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Reset Password
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setStage(2)}
              disabled={isResetting}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#111111] bg-white px-4 text-sm font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to OTP Verification
            </button>

            <Link
              to="/"
              className="text-center text-sm font-medium text-[#4B5563] underline-offset-4 hover:text-[#111111] hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              Back to Login
            </Link>
          </div>
        </form>
      ) : null}

      {/* Stage 4: Success State */}
      {stage === 4 ? (
        <div className="flex flex-col items-center gap-4 py-2 text-center">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-full border border-[#111111] bg-[#111111] text-white"
            aria-hidden="true"
          >
            <CheckCircle2 className="h-6 w-6" />
          </div>

          <div>
            <h2 className="text-lg font-semibold text-[#111111]">
              Password Reset Successful
            </h2>
            <p className="mt-1.5 text-sm text-[#4B5563]">
              Your password reset flow for{' '}
              <span className="font-medium text-[#111111]">{identifier}</span>{' '}
              is complete.
            </p>
          </div>

          <div className="w-full text-left">
            <StatusBanner
              tone="info"
              title="Frontend preview mode"
              message="No real password was modified on a server because backend authentication is not connected in this phase."
            />
          </div>

          <Link
            to="/"
            className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Login
          </Link>
        </div>
      ) : null}
    </AuthLayout>
  )
}
