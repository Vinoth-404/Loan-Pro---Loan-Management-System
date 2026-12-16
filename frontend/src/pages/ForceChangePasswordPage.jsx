import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { KeyRound, Loader2, LogOut } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import PasswordStrengthMeter from '../components/auth/forgot-password/PasswordStrengthMeter'
import PasswordField from '../components/ui/PasswordField'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import { changePassword } from '../services/authService'
import {
  evaluatePasswordStrength,
  validateConfirmPassword,
} from '../utils/authValidation'
import { getPortalHomePath } from '../utils/portalPaths'

export default function ForceChangePasswordPage() {
  const { user, isAuthReady, setAuthenticatedUser, signOut } = useAuth()
  const navigate = useNavigate()

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [touched, setTouched] = useState({
    current: false,
    next: false,
    confirm: false,
  })
  const [apiError, setApiError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  if (!isAuthReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white text-[#111111]">
        <div role="status" className="flex items-center gap-2 text-sm text-[#4B5563]">
          <Loader2 className="h-4 w-4 animate-spin text-[#111111]" aria-hidden="true" />
          <span>Verifying session...</span>
        </div>
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/" replace />
  }

  if (!user.forcePasswordChange) {
    return <Navigate to={getPortalHomePath(user)} replace />
  }

  const strength = evaluatePasswordStrength(newPassword)
  const currentError =
    touched.current && !currentPassword ? 'Current password is required.' : ''
  const nextError = touched.next ? strength.firstError : ''
  const confirmError = touched.confirm
    ? validateConfirmPassword(newPassword, confirmNewPassword, 'Confirm new password')
    : ''

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    setTouched({ current: true, next: true, confirm: true })
    setApiError('')

    if (
      !currentPassword ||
      !strength.isValid ||
      newPassword !== confirmNewPassword
    ) {
      return
    }

    setIsSubmitting(true)
    try {
      const response = await changePassword({
        currentPassword,
        newPassword,
        confirmNewPassword,
      })
      const updatedUser = response.user || {
        ...user,
        forcePasswordChange: false,
      }
      setAuthenticatedUser(updatedUser)
      navigate(getPortalHomePath(updatedUser), { replace: true })
    } catch (error) {
      setApiError(
        extractApiError(
          error,
          'Unable to update password. Please check your current password.',
        ),
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSignOut = async () => {
    await signOut()
    navigate('/', { replace: true })
  }

  return (
    <AuthLayout
      title="Change Password Required"
      subtitle="Update your temporary password before accessing your portal."
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <StatusBanner
          tone="info"
          title={`Signed in as ${user.fullName}`}
          message="For security reasons, you must set a new personal password on first sign-in."
        />

        {apiError ? (
          <StatusBanner tone="error" message={apiError} />
        ) : null}

        <PasswordField
          id="force-current-password"
          name="currentPassword"
          label="Temporary / Current Password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          onBlur={() => setTouched((prev) => ({ ...prev, current: true }))}
          error={currentError}
          required
          disabled={isSubmitting}
          autoComplete="current-password"
        />

        <PasswordField
          id="force-new-password"
          name="newPassword"
          label="New Password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          onBlur={() => setTouched((prev) => ({ ...prev, next: true }))}
          error={nextError}
          required
          disabled={isSubmitting}
          autoComplete="new-password"
        />

        <PasswordStrengthMeter evaluation={strength} />

        <PasswordField
          id="force-confirm-password"
          name="confirmNewPassword"
          label="Confirm New Password"
          value={confirmNewPassword}
          onChange={(e) => setConfirmNewPassword(e.target.value)}
          onBlur={() => setTouched((prev) => ({ ...prev, confirm: true }))}
          error={confirmError}
          required
          disabled={isSubmitting}
          autoComplete="new-password"
        />

        <div className="mt-1 flex flex-col gap-2.5">
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:bg-[#6B7280]"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Updating Password...
              </>
            ) : (
              <>
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Update Password & Continue
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleSignOut}
            disabled={isSubmitting}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </form>
    </AuthLayout>
  )
}
