import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import FormField from '../components/ui/FormField'
import StatusBanner from '../components/ui/StatusBanner'
import { extractApiError } from '../services/api'
import { requestForgotPasswordOtp } from '../services/authService'
import {
  detectAccountIdentifierType,
  validateAccountIdentifier,
} from '../utils/authValidation'

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('')
  const [identifierError, setIdentifierError] = useState('')
  const [identifierTouched, setIdentifierTouched] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [apiError, setApiError] = useState('')
  const [apiSuccess, setApiSuccess] = useState('')

  const identifierInputRef = useRef(null)
  const identifierType = detectAccountIdentifierType(identifier)

  const handleIdentifierChange = (event) => {
    const nextValue = event.target.value
    setIdentifier(nextValue)
    if (apiError) setApiError('')
    if (apiSuccess) setApiSuccess('')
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

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    const trimmed = identifier.trim()
    setIdentifier(trimmed)
    setIdentifierTouched(true)
    setApiError('')
    setApiSuccess('')

    const error = validateAccountIdentifier(trimmed)
    setIdentifierError(error)
    if (error) {
      identifierInputRef.current?.focus()
      return
    }

    setIsSubmitting(true)
    try {
      const response = await requestForgotPasswordOtp(trimmed)
      setApiSuccess(
        response?.message || 'Verification instructions have been sent.',
      )
    } catch (err) {
      setApiError(
        extractApiError(
          err,
          'Password reset OTP service is not configured. Contact an Admin to reset your password.',
        ),
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const identifierHint = !identifierError
    ? identifierTouched && identifierType === 'mobile'
      ? 'Detected: 10-digit Indian mobile number.'
      : identifierTouched && identifierType === 'username'
        ? 'Detected: Username.'
        : 'Enter your username or 10-digit Indian mobile number.'
    : undefined

  return (
    <AuthLayout
      title="Forgot password"
      subtitle="Enter your username or registered 10-digit Indian mobile number to request a reset."
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {apiError ? (
          <StatusBanner
            tone="error"
            title="Password recovery unavailable"
            message={apiError}
          />
        ) : null}

        {apiSuccess ? (
          <StatusBanner tone="info" message={apiSuccess} />
        ) : null}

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
          disabled={isSubmitting}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          inputRef={identifierInputRef}
        />

        <div className="mt-1 flex flex-col gap-3">
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#6B7280]"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Checking Reset Service...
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
    </AuthLayout>
  )
}
