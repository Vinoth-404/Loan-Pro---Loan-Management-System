import { useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { extractApiError } from '../../services/api'
import { changePassword } from '../../services/authService'
import {
  evaluatePasswordStrength,
  validateConfirmPassword,
} from '../../utils/authValidation'
import PasswordStrengthMeter from '../auth/forgot-password/PasswordStrengthMeter'
import { APP_UI } from '../ui/layoutTokens'
import PasswordField from '../ui/PasswordField'
import StatusBanner from '../ui/StatusBanner'

export default function CustomerSecurityPanel() {
  const { setAuthenticatedUser } = useAuth()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [touched, setTouched] = useState({
    current: false,
    next: false,
    confirm: false,
  })
  const [isSaving, setIsSaving] = useState(false)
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

  const handleSubmit = async (e) => {
    e.preventDefault()
    setTouched({ current: true, next: true, confirm: true })
    setErrorMessage('')
    setSuccessMessage('')

    if (!currentPassword) return
    if (strength.firstError) return
    const confErr = validateConfirmPassword(
      newPassword,
      confirmNewPassword,
      'Confirm new password',
    )
    if (confErr) return

    setIsSaving(true)
    try {
      const data = await changePassword({
        currentPassword,
        newPassword,
        confirmNewPassword,
      })
      if (data?.user) {
        setAuthenticatedUser(data.user)
      }
      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      setTouched({ current: false, next: false, confirm: false })
      setSuccessMessage(data?.message || 'Password updated successfully.')
    } catch (err) {
      setErrorMessage(
        extractApiError(err, 'Unable to change password. Check your current password.'),
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <section className={APP_UI.detailSectionCard}>
      <div className={APP_UI.detailSectionHeader}>
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#111111]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#111111]">
            Change Account Password
          </h3>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="mt-4 max-w-md space-y-4">
        {errorMessage ? (
          <StatusBanner
            tone="error"
            title="Password Change Failed"
            message={errorMessage}
          />
        ) : null}
        {successMessage ? (
          <StatusBanner
            tone="info"
            title="Password Updated"
            message={successMessage}
          />
        ) : null}

        <PasswordField
          id="customer-current-password"
          label="Current Password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, current: true }))}
          error={currentError}
          autoComplete="current-password"
          required
        />

        <div className="space-y-2">
          <PasswordField
            id="customer-new-password"
            label="New Password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, next: true }))}
            error={nextError}
            autoComplete="new-password"
            required
          />
          <PasswordStrengthMeter evaluation={strength} />
        </div>

        <PasswordField
          id="customer-confirm-password"
          label="Confirm New Password"
          value={confirmNewPassword}
          onChange={(e) => setConfirmNewPassword(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
          error={confirmError}
          autoComplete="new-password"
          required
        />

        <button type="submit" disabled={isSaving} className={APP_UI.btnPrimary}>
          {isSaving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          Update Password
        </button>
      </form>
    </section>
  )
}
