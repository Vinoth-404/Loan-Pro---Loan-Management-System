import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { Loader2, LogIn, Settings, UserPlus } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import FormField from '../components/ui/FormField'
import PasswordField from '../components/ui/PasswordField'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { useAuthForm } from '../hooks/useAuthForm'
import { extractApiError } from '../services/api'
import { login } from '../services/authService'
import { getSetupStatus } from '../services/setupService'
import {
  validateAccountIdentifier,
  validateRequired,
} from '../utils/authValidation'
import { getPortalHomePath } from '../utils/portalPaths'
import { prefetchRouteByPath } from '../utils/routeLoaders'

const LOGIN_VALIDATORS = {
  username: (value) => validateAccountIdentifier(value),
  password: (value) => validateRequired(value, 'Password'),
}

export default function LoginPage() {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [apiError, setApiError] = useState('')
  const [setupRequired, setSetupRequired] = useState(false)

  const { user, sessionNotice, setAuthenticatedUser, clearSessionNotice } =
    useAuth()
  const navigate = useNavigate()

  const {
    values,
    errors,
    registerRef,
    handleChange,
    handleBlur,
    validateAll,
  } = useAuthForm(
    {
      username: '',
      password: '',
      savePassword: false,
    },
    LOGIN_VALIDATORS
  )

  useEffect(() => {
    if (user) return undefined

    let active = true
    const controller = new AbortController()

    async function checkSetup() {
      try {
        const status = await getSetupStatus(controller.signal)
        if (!active) return
        setSetupRequired(!status.isInitialized && !status.setupLocked)
      } catch {
        // Ignore silent startup check failures; user can still attempt login
      }
    }

    checkSetup()
    return () => {
      active = false
      controller.abort()
    }
  }, [user])

  if (user) {
    return <Navigate to={getPortalHomePath(user)} replace />
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    setApiError('')
    clearSessionNotice?.()
    const isValid = validateAll(['username', 'password'])
    if (!isValid) return

    setIsSubmitting(true)
    try {
      const data = await login({
        identifier: values.username.trim(),
        password: values.password,
        rememberMe: values.savePassword,
      })
      const targetPath = getPortalHomePath(data.user)
      prefetchRouteByPath(targetPath)
      setAuthenticatedUser(data.user)
      navigate(targetPath, { replace: true })
    } catch (error) {
      setApiError(
        extractApiError(
          error,
          'Unable to sign in right now. Please try again.'
        )
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout title="Sign in">
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {setupRequired ? (
          <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5">
            <p className="text-xs font-semibold text-[#111111]">
              Initial Setup Required
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#4B5563]">
              No administrator account exists yet. Complete first-time setup to
              create your company and Admin account.
            </p>
            <Link
              to="/setup"
              className="mt-2.5 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#111111] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              Run First-Time Setup
            </Link>
          </div>
        ) : null}

        {sessionNotice && !apiError ? (
          <StatusBanner
            tone="info"
            title="Session update"
            message={sessionNotice}
          />
        ) : null}

        {apiError ? (
          <StatusBanner
            tone="error"
            title="Sign-in failed"
            message={apiError}
          />
        ) : null}

        <FormField
          id="login-username"
          name="username"
          label="Username or Mobile Number"
          value={values.username}
          onChange={(event) => {
            if (apiError) setApiError('')
            handleChange('username')(event)
          }}
          onBlur={handleBlur('username')}
          error={errors.username}
          required
          disabled={isSubmitting}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          inputRef={registerRef('username')}
        />

        <PasswordField
          id="login-password"
          name="password"
          label="Password"
          value={values.password}
          onChange={(event) => {
            if (apiError) setApiError('')
            handleChange('password')(event)
          }}
          onBlur={handleBlur('password')}
          error={errors.password}
          required
          disabled={isSubmitting}
          autoComplete="current-password"
          enterKeyHint="done"
          inputRef={registerRef('password')}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
          <div className="flex items-center gap-2">
            <input
              id="save-password"
              name="savePassword"
              type="checkbox"
              checked={values.savePassword}
              disabled={isSubmitting}
              onChange={handleChange('savePassword')}
              className="h-4 w-4 rounded border-[#E5E7EB] accent-[#111111] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed"
            />
            <label
              htmlFor="save-password"
              className="cursor-pointer select-none text-sm text-[#4B5563]"
            >
              Save password
            </label>
          </div>

          <Link
            to="/forgot-password"
            className="text-sm font-medium text-[#111111] underline-offset-4 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
          >
            Forgot password?
          </Link>
        </div>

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
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Login
            </>
          )}
        </button>

        <div className="border-t border-[#E5E7EB] pt-4">
          <p className="mb-2.5 text-center text-xs text-[#6B7280]">
            Register a new company?
          </p>
          <Link
            to="/register"
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#111111] bg-white px-4 text-sm font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            New Account
          </Link>

          <div className="mt-3 text-center">
            <Link
              to="/super-admin/login"
              className="text-xs font-medium text-[#6B7280] transition-colors hover:text-[#111111] hover:underline"
            >
              Super Admin Login
            </Link>
          </div>
        </div>
      </form>
    </AuthLayout>
  )
}
