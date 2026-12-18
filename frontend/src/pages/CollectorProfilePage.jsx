import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { KeyRound, Loader2, LogOut, UserCheck } from 'lucide-react'
import PasswordStrengthMeter from '../components/auth/forgot-password/PasswordStrengthMeter'
import AdminLayout from '../components/dashboard/AdminLayout'
import { APP_UI } from '../components/ui/layoutTokens'
import PasswordField from '../components/ui/PasswordField'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import { changePassword } from '../services/authService'
import {
  evaluatePasswordStrength,
  validateConfirmPassword,
} from '../utils/authValidation'
import { formatLoanDateTime } from '../utils/loanFormat'

function ProfileField({ label, value, mono = false }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
        {label}
      </p>
      <p
        className={`mt-1 text-sm font-medium text-[#111111] ${
          mono ? 'font-mono' : ''
        }`}
      >
        {value || '—'}
      </p>
    </div>
  )
}

export default function CollectorProfilePage() {
  const { user, setAuthenticatedUser, signOut } = useAuth()
  const navigate = useNavigate()

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [touched, setTouched] = useState({
    current: false,
    next: false,
    confirm: false,
  })
  const [isSaving, setIsSaving] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [successMessage, setSuccessMessage] = useState('')

  const strength = evaluatePasswordStrength(newPassword)
  const currentError =
    touched.current && !currentPassword ? 'Current password is required.' : ''
  const nextError = touched.next ? strength.firstError : ''
  const confirmError = touched.confirm
    ? validateConfirmPassword(
        newPassword,
        confirmNewPassword,
        'Confirm new password',
      )
    : ''

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSaving) return

    setTouched({ current: true, next: true, confirm: true })
    setErrorMessage('')
    setSuccessMessage('')

    if (
      !currentPassword ||
      !strength.isValid ||
      newPassword !== confirmNewPassword
    ) {
      return
    }

    setIsSaving(true)
    try {
      const response = await changePassword({
        currentPassword,
        newPassword,
        confirmNewPassword,
      })
      if (response?.user) {
        setAuthenticatedUser(response.user)
      }
      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      setTouched({ current: false, next: false, confirm: false })
      setSuccessMessage(
        response?.message || 'Your password has been updated securely.',
      )
    } catch (error) {
      setErrorMessage(
        extractApiError(
          error,
          'Unable to update password. Please verify your current password.',
        ),
      )
    } finally {
      setIsSaving(false)
    }
  }

  const handleLogout = async () => {
    if (isSigningOut) return
    setIsSigningOut(true)
    try {
      await signOut()
      navigate('/', { replace: true })
    } finally {
      setIsSigningOut(false)
    }
  }

  return (
    <AdminLayout title="Profile & Security">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Profile &amp; Security</h2>
          <button
            type="button"
            onClick={handleLogout}
            disabled={isSigningOut}
            className={APP_UI.btnOutlineDark}
          >
            {isSigningOut ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isSigningOut ? 'Signing out...' : 'Sign Out'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Account Details Card */}
          <section className={APP_UI.sectionCard}>
            <div className={APP_UI.sectionCardHeader}>
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#111111]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#111111]">
                  Collector Account Details
                </h3>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
              <ProfileField label="Full Name" value={user?.fullName} />
              <ProfileField label="Staff ID" value={user?.staffCode} mono />
              <ProfileField label="Username" value={user?.username} mono />
              <ProfileField
                label="Mobile Number"
                value={user?.mobileNumber}
                mono
              />
              <ProfileField label="Email" value={user?.email} />
              <ProfileField label="Role" value={user?.role} />
              <ProfileField label="Account Status" value={user?.status} />
              <ProfileField
                label="Last Password Update"
                value={
                  user?.lastPasswordResetAt
                    ? formatLoanDateTime(user.lastPasswordResetAt)
                    : 'Not recorded'
                }
              />
            </div>
          </section>

          {/* Change Password Card */}
          <section className={APP_UI.sectionCard}>
            <div className={APP_UI.sectionCardHeader}>
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#111111]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#111111]">
                  Change Password
                </h3>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-4 p-5">
              {errorMessage ? (
                <StatusBanner tone="error" message={errorMessage} />
              ) : null}
              {successMessage ? (
                <StatusBanner tone="success" message={successMessage} />
              ) : null}

              <PasswordField
                id="collector-current-password"
                label="Current Password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                onBlur={() => setTouched((p) => ({ ...p, current: true }))}
                error={currentError}
                required
                autoComplete="current-password"
              />

              <div>
                <PasswordField
                  id="collector-new-password"
                  label="New Password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  onBlur={() => setTouched((p) => ({ ...p, next: true }))}
                  error={nextError}
                  required
                  autoComplete="new-password"
                />
                <PasswordStrengthMeter evaluation={strength} />
              </div>

              <PasswordField
                id="collector-confirm-password"
                label="Confirm New Password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                onBlur={() => setTouched((p) => ({ ...p, confirm: true }))}
                error={confirmError}
                required
                autoComplete="new-password"
              />

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className={APP_UI.btnPrimary}
                >
                  {isSaving ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span>{isSaving ? 'Updating...' : 'Update Password'}</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </AdminLayout>
  )
}
