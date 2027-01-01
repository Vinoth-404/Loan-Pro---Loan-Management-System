import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, Loader2, Shield } from 'lucide-react'
import AuthLayout from '../../components/auth/AuthLayout'
import FormField from '../../components/ui/FormField'
import PasswordField from '../../components/ui/PasswordField'
import StatusBanner from '../../components/ui/StatusBanner'
import { useAuthForm } from '../../hooks/useAuthForm'
import { useSuperAdminAuth } from '../../hooks/useSuperAdminAuth'
import superAdminApi, {
  extractSuperAdminApiError,
} from '../../services/superAdminApi'
import { loginSuperAdmin } from '../../services/superAdminService'
import {
  detectAccountIdentifierType,
  normalizeIndianMobile,
  validateRequired,
} from '../../utils/authValidation'
import { prefetchRouteByPath } from '../../utils/routeLoaders'

function validateSuperAdminIdentifier(value) {
  const required = validateRequired(value, 'Username or mobile number')
  if (required) return required
  const trimmed = value.trim()
  if (detectAccountIdentifierType(trimmed) === 'mobile') {
    const normalized = normalizeIndianMobile(trimmed)
    if (!/^[6-9]\d{9}$/.test(normalized)) {
      return 'Enter a valid 10-digit Indian mobile number (starts with 6–9).'
    }
    return ''
  }
  if (!/^[a-zA-Z0-9._-]{3,50}$/.test(trimmed)) {
    return 'Username must be 3–50 characters (letters, numbers, ".", "_", or "-").'
  }
  return ''
}

const SA_LOGIN_VALIDATORS = {
  identifier: (value) => validateSuperAdminIdentifier(value),
  password: (value) => validateRequired(value, 'Password'),
}

export default function SuperAdminLoginPage() {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [apiError, setApiError] = useState('')

  const {
    superAdmin,
    sessionNotice,
    setAuthenticatedSuperAdmin,
    clearSessionNotice,
  } = useSuperAdminAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [noticeMessage, setNoticeMessage] = useState(
    () => location.state?.notice || sessionNotice || ''
  )

  const {
    values,
    errors,
    registerRef,
    handleChange,
    handleBlur,
    validateAll,
  } = useAuthForm(
    {
      identifier: '',
      password: '',
      rememberMe: false,
    },
    SA_LOGIN_VALIDATORS
  )

  useEffect(() => {
    if (superAdmin) return undefined

    const controller = new AbortController()
    superAdminApi
      .get('/health', { signal: controller.signal, timeout: 10000 })
      .catch(() => {
        // Silent background wake-up for cold instances; never blocks manual login
      })

    return () => controller.abort()
  }, [superAdmin])

  if (superAdmin) {
    return <Navigate to="/super-admin/dashboard" replace />
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    setApiError('')
    setNoticeMessage('')
    clearSessionNotice()
    const isValid = validateAll(['identifier', 'password'])
    if (!isValid) return

    setIsSubmitting(true)
    try {
      const data = await loginSuperAdmin({
        identifier: values.identifier.trim(),
        password: values.password,
        rememberMe: values.rememberMe,
      })
      prefetchRouteByPath('/super-admin/dashboard')
      setAuthenticatedSuperAdmin(data.user)
      navigate('/super-admin/dashboard', { replace: true })
    } catch (error) {
      setApiError(
        extractSuperAdminApiError(
          error,
          'Unable to sign in right now. Please try again.'
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout title="Super Admin Login">
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {(noticeMessage || sessionNotice) && !apiError ? (
          <StatusBanner
            tone={
              String(noticeMessage || sessionNotice)
                .toLowerCase()
                .includes('password')
                ? 'success'
                : 'info'
            }
            title={
              String(noticeMessage || sessionNotice)
                .toLowerCase()
                .includes('password')
                ? 'Password updated'
                : 'Session update'
            }
            message={noticeMessage || sessionNotice}
          />
        ) : null}
        {apiError ? (
          <StatusBanner
            tone="error"
            title="Authentication failed"
            message={apiError}
          />
        ) : null}

        <FormField
          id="sa-login-identifier"
          name="identifier"
          label="Username or Mobile Number"
          value={values.identifier}
          onChange={handleChange('identifier')}
          onBlur={handleBlur('identifier')}
          error={errors.identifier}
          required
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          inputRef={registerRef('identifier')}
        />

        <PasswordField
          id="sa-login-password"
          name="password"
          label="Password"
          value={values.password}
          onChange={handleChange('password')}
          onBlur={handleBlur('password')}
          error={errors.password}
          required
          autoComplete="current-password"
          enterKeyHint="done"
          inputRef={registerRef('password')}
        />

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#4B5563]">
          <input
            type="checkbox"
            checked={Boolean(values.rememberMe)}
            onChange={(event) => handleChange('rememberMe')(event.target.checked)}
            className="h-4 w-4 rounded border-[#D1D5DB] text-[#111111] focus:ring-[#111111]"
          />
          Keep me signed in on this device
        </label>

        <button
          type="submit"
          disabled={isSubmitting}
          className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#6B7280]"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Signing in...
            </>
          ) : (
            <>
              <Shield className="h-4 w-4" aria-hidden="true" />
              Sign In as Super Admin
            </>
          )}
        </button>

        <div className="border-t border-[#E5E7EB] pt-4 text-center">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4B5563] transition-colors hover:text-[#111111]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Company Login
          </Link>
        </div>
      </form>
    </AuthLayout>
  )
}
