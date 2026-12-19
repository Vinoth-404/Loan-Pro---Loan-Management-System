import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Loader2, UserPlus } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import FormField from '../components/ui/FormField'
import PasswordField from '../components/ui/PasswordField'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuthForm } from '../hooks/useAuthForm'
import { extractApiError } from '../services/api'
import { registerCompanyAccount } from '../services/authService'
import {
  evaluatePasswordStrength,
  validateCompanyName,
  validateConfirmPassword,
  validateFullName,
  validateIndianMobile,
  validateUsername,
} from '../utils/authValidation'

const REGISTER_VALIDATORS = {
  companyName: (value) => validateCompanyName(value),
  fullName: (value) => validateFullName(value),
  username: (value) => validateUsername(value),
  mobile: (value) => validateIndianMobile(value),
  password: (value) => {
    if (!value) return 'Password is required.'
    const check = evaluatePasswordStrength(value)
    return check.isValid ? '' : check.firstError
  },
  confirmPassword: (value, allValues) =>
    validateConfirmPassword(allValues.password, value),
}

export default function RegisterPage() {
  const [statusMessage, setStatusMessage] = useState('')
  const [apiError, setApiError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const {
    values,
    errors,
    registerRef,
    handleChange,
    handleBlur,
    validateAll,
  } = useAuthForm(
    {
      companyName: '',
      fullName: '',
      username: '',
      mobile: '',
      password: '',
      confirmPassword: '',
    },
    REGISTER_VALIDATORS
  )

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return
    setStatusMessage('')
    setApiError('')

    const isValid = validateAll([
      'companyName',
      'fullName',
      'username',
      'mobile',
      'password',
      'confirmPassword',
    ])
    if (!isValid) return

    setIsSubmitting(true)
    try {
      const response = await registerCompanyAccount({
        companyName: values.companyName.trim(),
        fullName: values.fullName.trim(),
        username: values.username.trim(),
        mobile: values.mobile.trim(),
        password: values.password,
        confirmPassword: values.confirmPassword,
      })
      const registeredCompany =
        response.company?.companyName || values.companyName.trim()
      const adminUsername = response.user?.username || values.username.trim()
      setStatusMessage(
        `${response.message || 'Company account created.'} Workspace "${registeredCompany}" is ready. Sign in as Admin (${adminUsername}).`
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
      title="Create company account"
      subtitle="Register an independent company workspace and owner Admin account."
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
            title="Company workspace created"
            message={statusMessage}
          />
        ) : null}

        <FormField
          id="register-company-name"
          name="companyName"
          label="Company Name"
          value={values.companyName}
          onChange={handleChange('companyName')}
          onBlur={handleBlur('companyName')}
          error={errors.companyName}
          required
          autoComplete="organization"
          enterKeyHint="next"
          inputRef={registerRef('companyName')}
        />

        <FormField
          id="register-full-name"
          name="fullName"
          label="Admin Full Name"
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
          onChange={handleChange('mobile')}
          onBlur={handleBlur('mobile')}
          error={errors.mobile}
          hint="10-digit Indian mobile number (starts with 6–9)."
          required
          autoComplete="tel"
          enterKeyHint="next"
          inputRef={registerRef('mobile')}
        />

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
            to="/login"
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
