import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Loader2, UserPlus } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import FormField from '../components/ui/FormField'
import OtpVerificationSection from '../components/ui/OtpVerificationSection'
import PasswordField from '../components/ui/PasswordField'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuthForm } from '../hooks/useAuthForm'
import { extractApiError } from '../services/api'
import {
  fetchRegistrationConfig,
  registerCustomerAccount,
} from '../services/authService'
import {
  evaluatePasswordStrength,
  validateConfirmPassword,
  validateFullName,
  validateIndianMobile,
  validateOtp,
  validateUsername,
} from '../utils/authValidation'

const REGISTER_VALIDATORS = {
  fullName: (value) => validateFullName(value),
  username: (value) => validateUsername(value),
  mobile: (value) => validateIndianMobile(value),
  otp: (value) => validateOtp(value),
  password: (value) => {
    if (!value) return 'Password is required.'
    const check = evaluatePasswordStrength(value)
    return check.isValid ? '' : check.firstError
  },
  confirmPassword: (value, allValues) =>
    validateConfirmPassword(allValues.password, value),
}

const CLIENT_TEST_OTP_BYPASS_HINT =
  String(import.meta.env?.VITE_APP_ENV || '')
    .trim()
    .toLowerCase() === 'test' &&
  String(import.meta.env?.VITE_ALLOW_OTP_BYPASS || '')
    .trim()
    .toLowerCase() === 'true'

export default function RegisterPage() {
  const [isOtpRequired, setIsOtpRequired] = useState(!CLIENT_TEST_OTP_BYPASS_HINT)
  const [otpStatus, setOtpStatus] = useState('idle') // 'idle' | 'sent' | 'verified'
  const [otpFeedback, setOtpFeedback] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [apiError, setApiError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    fetchRegistrationConfig(controller.signal)
      .then((config) => {
        if (!active || typeof config?.otpRequired !== 'boolean') return
        setIsOtpRequired(config.otpRequired)
      })
      .catch(() => {
        // Fail closed unless the client build explicitly enabled test hints.
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [])

  const {
    values,
    errors,
    registerRef,
    handleChange,
    handleBlur,
    setFieldError,
    validateSingle,
    validateAll,
  } = useAuthForm(
    {
      fullName: '',
      username: '',
      mobile: '',
      otp: '',
      password: '',
      confirmPassword: '',
    },
    REGISTER_VALIDATORS
  )

  const handleMobileChange = (event) => {
    handleChange('mobile')(event)
    if (otpStatus !== 'idle') {
      setOtpStatus('idle')
      setOtpFeedback('')
    }
  }

  const handleOtpInputChange = (nextOtp) => {
    handleChange('otp')(nextOtp)
    if (otpStatus === 'verified') {
      setOtpStatus('sent')
      setOtpFeedback('')
    }
  }

  const handleSendOtp = () => {
    setStatusMessage('')
    if (!validateSingle('mobile')) {
      setOtpFeedback('Enter a valid 10-digit Indian mobile number first.')
      return
    }
    setOtpStatus('sent')
    setOtpFeedback(
      'OTP preview dispatched (UI only — SMS gateway is not connected yet).'
    )
  }

  const handleVerifyOtp = () => {
    setStatusMessage('')
    if (!validateSingle('otp')) {
      setOtpFeedback('')
      return
    }
    setOtpStatus('verified')
    setOtpFeedback(
      'OTP verified in UI preview (backend verification is not connected yet).'
    )
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return
    setStatusMessage('')
    setApiError('')

    const fieldsToValidate = isOtpRequired
      ? ['fullName', 'username', 'mobile', 'otp', 'password', 'confirmPassword']
      : ['fullName', 'username', 'mobile', 'password', 'confirmPassword']

    const isValid = validateAll(fieldsToValidate)
    if (!isValid) return

    if (isOtpRequired && otpStatus !== 'verified') {
      setFieldError(
        'otp',
        'Please click Verify OTP to complete OTP verification.'
      )
      return
    }

    setIsSubmitting(true)
    try {
      const payload = {
        fullName: values.fullName.trim(),
        username: values.username.trim(),
        mobile: values.mobile.trim(),
        password: values.password,
      }
      if (isOtpRequired) {
        payload.otp = values.otp.trim()
        payload.otpVerified = true
      }

      const response = await registerCustomerAccount(payload)
      setStatusMessage(
        `${response.message} Your Customer ID is ${response.customer?.customerCode || ''}.`
      )
    } catch (error) {
      setApiError(
        extractApiError(
          error,
          'Unable to complete registration. Please try again.'
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout
      title="Create customer account"
      subtitle="Register a new customer account for Loan Pro Management."
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {apiError ? (
          <StatusBanner
            tone="error"
            title="Registration failed"
            message={apiError}
          />
        ) : null}

        {statusMessage ? (
          <StatusBanner
            tone="info"
            title="Customer account created"
            message={statusMessage}
          />
        ) : null}

        <FormField
          id="register-full-name"
          name="fullName"
          label="Full Name"
          value={values.fullName}
          onChange={handleChange('fullName')}
          onBlur={handleBlur('fullName')}
          error={errors.fullName}
          required
          autoComplete="name"
          enterKeyHint="next"
          inputRef={registerRef('fullName')}
        />

        <FormField
          id="register-username"
          name="username"
          label="Username"
          value={values.username}
          onChange={handleChange('username')}
          onBlur={handleBlur('username')}
          error={errors.username}
          hint="3–30 characters; letters, numbers, '.', '_', or '-'."
          required
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          inputRef={registerRef('username')}
        />

        <FormField
          id="register-mobile"
          name="mobile"
          label="Mobile Number"
          type="tel"
          inputMode="tel"
          value={values.mobile}
          onChange={handleMobileChange}
          onBlur={handleBlur('mobile')}
          error={errors.mobile}
          hint="10-digit Indian mobile number (starts with 6–9)."
          required
          autoComplete="tel"
          enterKeyHint="next"
          inputRef={registerRef('mobile')}
        />

        {isOtpRequired ? (
          <OtpVerificationSection
            id="register-otp"
            otpValue={values.otp}
            onOtpChange={handleOtpInputChange}
            onOtpBlur={handleBlur('otp')}
            otpError={errors.otp}
            status={otpStatus}
            onSendOtp={handleSendOtp}
            onVerifyOtp={handleVerifyOtp}
            feedback={otpFeedback}
            inputRef={registerRef('otp')}
          />
        ) : null}

        <PasswordField
          id="register-password"
          name="password"
          label="Password"
          value={values.password}
          onChange={handleChange('password')}
          onBlur={handleBlur('password')}
          error={errors.password}
          hint="Minimum 8 characters with uppercase, lowercase, number, and special character."
          required
          autoComplete="new-password"
          enterKeyHint="next"
          inputRef={registerRef('password')}
        />

        <PasswordField
          id="register-confirm-password"
          name="confirmPassword"
          label="Confirm Password"
          value={values.confirmPassword}
          onChange={handleChange('confirmPassword')}
          onBlur={handleBlur('confirmPassword')}
          error={errors.confirmPassword}
          required
          autoComplete="new-password"
          enterKeyHint="done"
          inputRef={registerRef('confirmPassword')}
        />

        <div className="mt-1 flex flex-col gap-3">
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            )}
            {isSubmitting ? 'Creating Account...' : 'Create Account'}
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
