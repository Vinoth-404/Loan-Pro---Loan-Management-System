import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RotateCcw,
} from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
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

const STAGES = [
  { step: 1, label: 'Identify' },
  { step: 2, label: 'Reset' },
]

export default function ForgotPasswordPage() {
  // Stage: 1 = Identify, 2 = Reset Password, 3 = Success
  const [stage, setStage] = useState(1)

  // Step 1: Identify state
  const [identifier, setIdentifier] = useState('')
  const [identifierError, setIdentifierError] = useState('')
  const [identifierTouched, setIdentifierTouched] = useState(false)
  const [isIdentifying, setIsIdentifying] = useState(false)

  // Step 2: Reset Password state
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [newPasswordTouched, setNewPasswordTouched] = useState(false)
  const [confirmPasswordTouched, setConfirmPasswordTouched] = useState(false)
  const [isResetting, setIsResetting] = useState(false)

  const identifierInputRef = useRef(null)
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

  // Cleanup simulated async action timers on unmount
  useEffect(() => {
    return () => {
      if (actionTimerRef.current) {
        clearTimeout(actionTimerRef.current)
      }
    }
  }, [])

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
      setStage(2)
    }, 300)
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
      setStage(3)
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
        ? 'Create a strong new password for your account.'
        : 'Your frontend password reset preview is complete.'

  return (
    <AuthLayout title="Forgot password" subtitle={stageSubtitle}>
      {/* 2-Stage Stepper */}
      <nav aria-label="Password reset progress" className="mb-5">
        <ol className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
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

      {/* Stage 2: Reset Password */}
      {stage === 2 ? (
        <form
          onSubmit={handleResetSubmit}
          noValidate
          className="flex flex-col gap-4"
        >
          <StatusBanner
            tone="info"
            title="Account identified"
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
              onClick={() => setStage(1)}
              disabled={isResetting}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#111111] bg-white px-4 text-sm font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF]"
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

      {/* Stage 3: Success State */}
      {stage === 3 ? (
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
