import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { KeyRound, Loader2, Pencil, ShieldAlert, UserCheck } from 'lucide-react'
import PasswordStrengthMeter from '../../components/auth/forgot-password/PasswordStrengthMeter'
import SuperAdminLayout from '../../components/superAdmin/SuperAdminLayout'
import {
  AppErrorState,
  AppLoadingState,
} from '../../components/ui/DataStates'
import FormField from '../../components/ui/FormField'
import PasswordField from '../../components/ui/PasswordField'
import StatusBanner from '../../components/ui/StatusBanner'
import { APP_UI } from '../../components/ui/layoutTokens'
import { useSuperAdminAuth } from '../../hooks/useSuperAdminAuth'
import { extractSuperAdminApiError } from '../../services/superAdminApi'
import {
  changeSuperAdminPassword,
  fetchSuperAdminProfile,
  fetchSuperAdminRetentionPolicy,
  updateSuperAdminProfile,
  updateSuperAdminRetentionPolicy,
} from '../../services/superAdminService'
import {
  evaluatePasswordStrength,
  normalizeIndianMobile,
  validateConfirmPassword,
  validateIndianMobile,
} from '../../utils/authValidation'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,50}$/

function formatDateTime(value) {
  if (!value) return 'Not recorded'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function validateProfileValues({ fullName, username, mobileNumber, email }) {
  const errors = {}
  const trimmedName = String(fullName || '')
    .trim()
    .replace(/\s+/g, ' ')
  if (!trimmedName) {
    errors.fullName = 'Full Name is required.'
  } else if (trimmedName.length < 2 || trimmedName.length > 120) {
    errors.fullName = 'Full Name must be between 2 and 120 characters.'
  }

  const normalizedUsername = String(username || '')
    .trim()
    .toLowerCase()
  if (!normalizedUsername) {
    errors.username = 'Username is required.'
  } else if (!USERNAME_REGEX.test(normalizedUsername)) {
    errors.username =
      'Username must be 3–50 characters (letters, numbers, ".", "_", or "-").'
  }

  const trimmedMobile = String(mobileNumber || '').trim()
  if (trimmedMobile) {
    const mobileError = validateIndianMobile(trimmedMobile)
    if (mobileError) {
      errors.mobileNumber = mobileError
    }
  }

  const normalizedEmail = String(email || '')
    .trim()
    .toLowerCase()
  if (!normalizedEmail) {
    errors.email = 'Email address is required.'
  } else if (normalizedEmail.length > 150 || !EMAIL_REGEX.test(normalizedEmail)) {
    errors.email = 'Enter a valid email address.'
  }

  return errors
}

function ReadOnlyDetailItem({ label, value, mono = false }) {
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

export default function SuperAdminSettingsPage() {
  const { setAuthenticatedSuperAdmin, clearSuperAdminSession } =
    useSuperAdminAuth()
  const navigate = useNavigate()

  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // Section A — Personal Details state
  const [isEditingProfile, setIsEditingProfile] = useState(false)
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    username: '',
    mobileNumber: '',
    email: '',
  })
  const [profileFieldErrors, setProfileFieldErrors] = useState({})
  const [isSavingProfile, setIsSavingProfile] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [profileSuccess, setProfileSuccess] = useState('')

  // Section B — Change Password state
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [pwdTouched, setPwdTouched] = useState({
    current: false,
    next: false,
    confirm: false,
  })
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false)
  const [passwordError, setPasswordError] = useState('')

  // Section C — Retention Policy state
  const [retentionDaysInput, setRetentionDaysInput] = useState('')
  const [savedRetentionDays, setSavedRetentionDays] = useState(null)
  const [isSavingRetention, setIsSavingRetention] = useState(false)
  const [retentionError, setRetentionError] = useState('')
  const [retentionSuccess, setRetentionSuccess] = useState('')

  const loadProfile = useCallback(async (signal) => {
    setLoading(true)
    setLoadError('')
    try {
      const [res, retentionRes] = await Promise.all([
        fetchSuperAdminProfile(signal),
        fetchSuperAdminRetentionPolicy(signal).catch(() => null),
      ])
      const nextProfile = res?.profile || null
      setProfile(nextProfile)
      if (nextProfile) {
        setProfileForm({
          fullName: nextProfile.fullName || '',
          username: nextProfile.username || '',
          mobileNumber: nextProfile.mobileNumber || '',
          email: nextProfile.email || '',
        })
      }
      if (retentionRes) {
        const days = retentionRes.retentionDays ?? null
        setSavedRetentionDays(days)
        setRetentionDaysInput(days != null ? String(days) : '')
      }
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
      setLoadError(
        extractSuperAdminApiError(
          err,
          'Unable to load Super Admin account settings.'
        )
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadProfile(controller.signal))
    return () => controller.abort()
  }, [loadProfile])

  const handleStartEditProfile = () => {
    if (!profile) return
    setProfileForm({
      fullName: profile.fullName || '',
      username: profile.username || '',
      mobileNumber: profile.mobileNumber || '',
      email: profile.email || '',
    })
    setProfileFieldErrors({})
    setProfileError('')
    setProfileSuccess('')
    setIsEditingProfile(true)
  }

  const handleCancelEditProfile = () => {
    if (profile) {
      setProfileForm({
        fullName: profile.fullName || '',
        username: profile.username || '',
        mobileNumber: profile.mobileNumber || '',
        email: profile.email || '',
      })
    }
    setProfileFieldErrors({})
    setProfileError('')
    setIsEditingProfile(false)
  }

  const handleProfileInputChange = (field) => (event) => {
    const nextValue = event.target.value
    setProfileForm((prev) => ({ ...prev, [field]: nextValue }))
    if (profileFieldErrors[field]) {
      setProfileFieldErrors((prev) => {
        const next = { ...prev }
        delete next[field]
        return next
      })
    }
  }

  const handleProfileSubmit = async (event) => {
    event.preventDefault()
    if (isSavingProfile) return

    setProfileError('')
    setProfileSuccess('')

    const errors = validateProfileValues(profileForm)
    if (Object.keys(errors).length > 0) {
      setProfileFieldErrors(errors)
      return
    }

    const trimmedMobile = profileForm.mobileNumber.trim()
    const normalizedPayload = {
      fullName: profileForm.fullName.trim().replace(/\s+/g, ' '),
      username: profileForm.username.trim().toLowerCase(),
      mobileNumber: trimmedMobile ? normalizeIndianMobile(trimmedMobile) : '',
      email: profileForm.email.trim().toLowerCase(),
    }

    setIsSavingProfile(true)
    try {
      const res = await updateSuperAdminProfile(normalizedPayload)
      const updatedProfile = res?.profile
      if (updatedProfile) {
        setProfile(updatedProfile)
        setProfileForm({
          fullName: updatedProfile.fullName || '',
          username: updatedProfile.username || '',
          mobileNumber: updatedProfile.mobileNumber || '',
          email: updatedProfile.email || '',
        })
        setAuthenticatedSuperAdmin({
          id: updatedProfile.id,
          fullName: updatedProfile.fullName,
          username: updatedProfile.username,
          mobileNumber: updatedProfile.mobileNumber || '',
          email: updatedProfile.email,
          role: updatedProfile.role,
          scope: updatedProfile.scope,
          status: updatedProfile.status,
        })
      }
      setIsEditingProfile(false)
      setProfileFieldErrors({})
      setProfileSuccess(
        res?.message || 'Profile details updated successfully.'
      )
    } catch (err) {
      setProfileError(
        extractSuperAdminApiError(
          err,
          'Unable to update profile details. Please review your input.'
        )
      )
    } finally {
      setIsSavingProfile(false)
    }
  }

  const strength = evaluatePasswordStrength(newPassword)
  const currentPasswordError =
    pwdTouched.current && !currentPassword
      ? 'Current password is required.'
      : ''
  let newPasswordError = ''
  if (pwdTouched.next) {
    if (!strength.isValid) {
      newPasswordError = strength.firstError
    } else if (currentPassword && newPassword === currentPassword) {
      newPasswordError =
        'New password must be different from your current password.'
    }
  }
  const confirmPasswordError = pwdTouched.confirm
    ? validateConfirmPassword(
        newPassword,
        confirmNewPassword,
        'Confirm new password'
      )
    : ''

  const handlePasswordSubmit = async (event) => {
    event.preventDefault()
    if (isUpdatingPassword) return

    setPwdTouched({ current: true, next: true, confirm: true })
    setPasswordError('')

    if (
      !currentPassword ||
      !strength.isValid ||
      newPassword === currentPassword ||
      !confirmNewPassword ||
      newPassword !== confirmNewPassword
    ) {
      return
    }

    setIsUpdatingPassword(true)
    try {
      const res = await changeSuperAdminPassword({
        currentPassword,
        newPassword,
        confirmNewPassword,
      })
      const notice =
        res?.message ||
        'Password updated successfully. Please sign in with your new password.'
      clearSuperAdminSession(notice)
      navigate('/super-admin/login', {
        replace: true,
        state: { notice },
      })
    } catch (err) {
      setPasswordError(
        extractSuperAdminApiError(
          err,
          'Unable to update password. Verify your current password and try again.'
        )
      )
    } finally {
      setIsUpdatingPassword(false)
    }
  }

  const handleRetentionSubmit = async (event) => {
    event.preventDefault()
    if (isSavingRetention) return

    setRetentionError('')
    setRetentionSuccess('')

    const parsed = Number.parseInt(retentionDaysInput.trim(), 10)
    if (
      !/^\d+$/.test(retentionDaysInput.trim()) ||
      Number.isNaN(parsed) ||
      parsed < 1 ||
      parsed > 3650
    ) {
      setRetentionError(
        'Retention period must be a whole number between 1 and 3650 days.'
      )
      return
    }

    setIsSavingRetention(true)
    try {
      const res = await updateSuperAdminRetentionPolicy({
        retentionDays: parsed,
      })
      setSavedRetentionDays(res.retentionDays)
      setRetentionDaysInput(String(res.retentionDays))
      setRetentionSuccess(
        res.message ||
          `Company closure retention policy set to ${res.retentionDays} days.`
      )
    } catch (err) {
      setRetentionError(
        extractSuperAdminApiError(
          err,
          'Unable to save data retention policy.'
        )
      )
    } finally {
      setIsSavingRetention(false)
    }
  }

  return (
    <SuperAdminLayout title="Settings">
      <div className={APP_UI.pageContainer}>
        {loading && !profile ? (
          <AppLoadingState message="Loading Super Admin settings..." />
        ) : loadError && !profile ? (
          <AppErrorState message={loadError} onRetry={() => loadProfile()} />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Section A: Personal Details */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <div className="flex items-center gap-2">
                  <UserCheck
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h2 className="text-sm font-semibold text-[#111111]">
                    Personal Details
                  </h2>
                </div>
                {!isEditingProfile ? (
                  <button
                    type="button"
                    onClick={handleStartEditProfile}
                    className={APP_UI.btnSecondary}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit Profile
                  </button>
                ) : null}
              </div>

              <div className="flex flex-col gap-5 p-4 sm:p-5">
                {profileSuccess ? (
                  <StatusBanner
                    tone="success"
                    title="Profile updated"
                    message={profileSuccess}
                  />
                ) : null}
                {profileError ? (
                  <StatusBanner
                    tone="error"
                    title="Unable to save profile"
                    message={profileError}
                  />
                ) : null}

                <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4 min-[380px]:grid-cols-2 sm:grid-cols-4 sm:gap-4">
                  <ReadOnlyDetailItem
                    label="Account ID"
                    value={profile?.id ? `SA-${profile.id}` : '—'}
                    mono
                  />
                  <ReadOnlyDetailItem label="Role" value={profile?.role} />
                  <ReadOnlyDetailItem label="Status" value={profile?.status} />
                  <ReadOnlyDetailItem
                    label="Last Login"
                    value={formatDateTime(profile?.lastLoginAt)}
                  />
                </div>

                {isEditingProfile ? (
                  <form
                    onSubmit={handleProfileSubmit}
                    noValidate
                    className="flex flex-col gap-4"
                  >
                    <FormField
                      id="sa-profile-fullname"
                      name="fullName"
                      label="Full Name"
                      value={profileForm.fullName}
                      onChange={handleProfileInputChange('fullName')}
                      error={profileFieldErrors.fullName}
                      required
                      maxLength={120}
                      autoComplete="name"
                    />

                    <FormField
                      id="sa-profile-username"
                      name="username"
                      label="Username"
                      value={profileForm.username}
                      onChange={handleProfileInputChange('username')}
                      error={profileFieldErrors.username}
                      required
                      maxLength={50}
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                    />

                    <FormField
                      id="sa-profile-mobile"
                      name="mobileNumber"
                      type="tel"
                      label="Mobile Number"
                      value={profileForm.mobileNumber}
                      onChange={handleProfileInputChange('mobileNumber')}
                      error={profileFieldErrors.mobileNumber}
                      maxLength={16}
                      inputMode="numeric"
                      autoComplete="tel"
                    />

                    <FormField
                      id="sa-profile-email"
                      name="email"
                      type="email"
                      label="Email Address"
                      value={profileForm.email}
                      onChange={handleProfileInputChange('email')}
                      error={profileFieldErrors.email}
                      required
                      maxLength={150}
                      autoComplete="email"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                    />

                    <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
                      <button
                        type="button"
                        onClick={handleCancelEditProfile}
                        disabled={isSavingProfile}
                        className={APP_UI.btnSecondary}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSavingProfile}
                        className={APP_UI.btnPrimary}
                      >
                        {isSavingProfile ? (
                          <>
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin"
                              aria-hidden="true"
                            />
                            Saving...
                          </>
                        ) : (
                          'Save Changes'
                        )}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <ReadOnlyDetailItem
                      label="Full Name"
                      value={profile?.fullName}
                    />
                    <ReadOnlyDetailItem
                      label="Username"
                      value={profile?.username}
                      mono
                    />
                    <ReadOnlyDetailItem
                      label="Mobile Number"
                      value={profile?.mobileNumber || 'Not set'}
                      mono={Boolean(profile?.mobileNumber)}
                    />
                    <ReadOnlyDetailItem
                      label="Email Address"
                      value={profile?.email}
                    />
                  </div>
                )}
              </div>
            </section>

            {/* Section B: Change Password */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <div className="flex items-center gap-2">
                  <KeyRound
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h2 className="text-sm font-semibold text-[#111111]">
                    Change Password
                  </h2>
                </div>
              </div>

              <form
                onSubmit={handlePasswordSubmit}
                noValidate
                className="flex flex-col gap-4 p-5"
              >
                {passwordError ? (
                  <StatusBanner
                    tone="error"
                    title="Password update failed"
                    message={passwordError}
                  />
                ) : null}

                <PasswordField
                  id="sa-current-password"
                  name="currentPassword"
                  label="Current Password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  onBlur={() =>
                    setPwdTouched((prev) => ({ ...prev, current: true }))
                  }
                  error={currentPasswordError}
                  required
                  autoComplete="current-password"
                />

                <div>
                  <PasswordField
                    id="sa-new-password"
                    name="newPassword"
                    label="New Password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    onBlur={() =>
                      setPwdTouched((prev) => ({ ...prev, next: true }))
                    }
                    error={newPasswordError}
                    required
                    autoComplete="new-password"
                  />
                  <PasswordStrengthMeter evaluation={strength} />
                </div>

                <PasswordField
                  id="sa-confirm-new-password"
                  name="confirmNewPassword"
                  label="Confirm New Password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  onBlur={() =>
                    setPwdTouched((prev) => ({ ...prev, confirm: true }))
                  }
                  error={confirmPasswordError}
                  required
                  autoComplete="new-password"
                />

                <div className="flex justify-end border-t border-[#E5E7EB] pt-4">
                  <button
                    type="submit"
                    disabled={isUpdatingPassword}
                    className={APP_UI.btnPrimary}
                  >
                    {isUpdatingPassword ? (
                      <>
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                        Updating Password...
                      </>
                    ) : (
                      'Update Password'
                    )}
                  </button>
                </div>
              </form>
            </section>

            {/* Section C: Company Closure Data Retention Policy */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <div className="flex items-center gap-2">
                  <ShieldAlert
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="text-sm font-semibold text-[#111111]">
                      Company Closure Retention Policy
                    </h2>
                    <p className="mt-0.5 text-xs text-[#6B7280]">
                      Closed companies are retained before permanent deletion is
                      permitted. Permanent deletion stays disabled until
                      configured.
                    </p>
                  </div>
                </div>
                <span className="text-xs font-medium text-[#111111]">
                  {savedRetentionDays != null
                    ? `${savedRetentionDays} days`
                    : 'Not configured'}
                </span>
              </div>

              <form
                onSubmit={handleRetentionSubmit}
                className="flex flex-col gap-4 p-4 sm:p-5"
              >
                {retentionSuccess ? (
                  <StatusBanner
                    tone="info"
                    title="Retention policy updated"
                    message={retentionSuccess}
                  />
                ) : null}

                {retentionError ? (
                  <StatusBanner
                    tone="error"
                    title="Validation error"
                    message={retentionError}
                  />
                ) : null}

                <FormField
                  id="sa-retention-days"
                  name="retentionDays"
                  label="Retention Period (Days)"
                  type="number"
                  min={1}
                  max={3650}
                  value={retentionDaysInput}
                  onChange={(e) => setRetentionDaysInput(e.target.value)}
                  placeholder="Enter retention days (1–3650)"
                  helperText="Allowed range: 1 to 3650 days. Updating this policy applies to newly approved closures and recalculates open retention windows."
                  required
                />

                <div className="flex justify-end border-t border-[#E5E7EB] pt-4">
                  <button
                    type="submit"
                    disabled={isSavingRetention}
                    className={APP_UI.btnPrimary}
                  >
                    {isSavingRetention ? (
                      <>
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                        Saving Policy...
                      </>
                    ) : (
                      'Save Retention Policy'
                    )}
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}
      </div>
    </SuperAdminLayout>
  )
}
