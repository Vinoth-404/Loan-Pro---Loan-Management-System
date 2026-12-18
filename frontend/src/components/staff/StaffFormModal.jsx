import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { extractApiError } from '../../services/api'
import {
  normalizeIndianMobile,
  validateConfirmPassword,
  validateFullName,
  validateIndianMobile,
} from '../../utils/authValidation'
import FormField from '../ui/FormField'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import PasswordField from '../ui/PasswordField'
import StatusBanner from '../ui/StatusBanner'
import StaffPasswordSection from './StaffPasswordSection'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function validateStaffEmail(value) {
  const trimmed = String(value || '').trim()
  if (!trimmed) return 'Email address is required.'
  if (trimmed.length > 150 || !EMAIL_REGEX.test(trimmed)) {
    return 'Enter a valid email address.'
  }
  return ''
}

function validateStaffUsername(value) {
  const trimmed = String(value || '').trim()
  if (!trimmed) return 'Username is required.'
  if (!/^[a-zA-Z0-9._-]{3,50}$/.test(trimmed)) {
    return 'Username must be 3–50 characters (letters, numbers, ".", "_", or "-").'
  }
  return ''
}

function validateStaffPassword(password) {
  const raw = String(password || '')
  if (!raw) return 'Password is required.'
  if (raw.length < 8) return 'Password must be at least 8 characters.'
  if (!/[A-Z]/.test(raw)) {
    return 'Password must include at least one uppercase letter.'
  }
  if (!/[a-z]/.test(raw)) {
    return 'Password must include at least one lowercase letter.'
  }
  if (!/\d/.test(raw)) {
    return 'Password must include at least one number.'
  }
  if (!/[^A-Za-z0-9]/.test(raw)) {
    return 'Password must include at least one special character.'
  }
  return ''
}

function buildInitialForm(initialStaff, assignableRoles) {
  if (initialStaff) {
    return {
      fullName: initialStaff.fullName || '',
      mobileNumber: initialStaff.mobileNumber || '',
      email: initialStaff.email || '',
      role: initialStaff.role || assignableRoles[0]?.roleName || '',
      username: initialStaff.username || '',
      password: '',
      confirmPassword: '',
    }
  }

  return {
    fullName: '',
    mobileNumber: '',
    email: '',
    role: assignableRoles[0]?.roleName || '',
    username: '',
    password: '',
    confirmPassword: '',
  }
}

export default function StaffFormModal({
  isOpen,
  mode,
  initialStaff = null,
  assignableRoles = [],
  onClose,
  onSave,
  onStaffUpdated,
}) {
  const { user } = useAuth()
  const isAdmin = user?.role === 'Admin'
  const nameInputRef = useRef(null)
  const isEdit = mode === 'edit'

  const [staffSnapshot, setStaffSnapshot] = useState(initialStaff)
  const [form, setForm] = useState(() =>
    buildInitialForm(initialStaff, assignableRoles),
  )
  const [errors, setErrors] = useState({})
  const [apiError, setApiError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handlePasswordStaffUpdated = useCallback(
    (updatedStaff) => {
      if (!updatedStaff) return
      setStaffSnapshot(updatedStaff)
      onStaffUpdated?.(updatedStaff)
    },
    [onStaffUpdated],
  )

  useEffect(() => {
    if (!isOpen) return
    requestAnimationFrame(() => {
      nameInputRef.current?.focus()
    })
  }, [isOpen])

  if (!isOpen) return null

  const roleOptions = [...assignableRoles]
  if (
    isEdit &&
    initialStaff?.role &&
    !roleOptions.some((r) => r.roleName === initialStaff.role)
  ) {
    roleOptions.unshift({
      roleName: initialStaff.role,
      isActive: false,
    })
  }

  const handleFieldChange = (key) => (event) => {
    const value = event.target.value
    setForm((prev) => ({ ...prev, [key]: value }))
    if (errors[key]) {
      setErrors((prev) => ({ ...prev, [key]: '' }))
    }
    if (apiError) setApiError('')
  }

  const validateAll = () => {
    const nextErrors = {}

    const fullNameErr = validateFullName(form.fullName)
    if (fullNameErr) nextErrors.fullName = fullNameErr

    const mobileErr = validateIndianMobile(form.mobileNumber)
    if (mobileErr) nextErrors.mobileNumber = mobileErr

    const emailErr = validateStaffEmail(form.email)
    if (emailErr) nextErrors.email = emailErr

    if (!form.role) {
      nextErrors.role = 'Role is required.'
    }

    const usernameErr = validateStaffUsername(form.username)
    if (usernameErr) nextErrors.username = usernameErr

    if (!isEdit) {
      const passErr = validateStaffPassword(form.password)
      if (passErr) nextErrors.password = passErr

      const confirmErr = validateConfirmPassword(
        form.password,
        form.confirmPassword,
      )
      if (confirmErr) nextErrors.confirmPassword = confirmErr
    }

    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSaving) return
    if (!validateAll()) return

    setIsSaving(true)
    setApiError('')
    try {
      const payload = {
        fullName: form.fullName.trim(),
        mobileNumber: normalizeIndianMobile(form.mobileNumber),
        email: form.email.trim().toLowerCase(),
        role: form.role,
        username: form.username.trim(),
      }
      if (!isEdit) {
        payload.password = form.password
        payload.confirmPassword = form.confirmPassword
      }
      await onSave(payload)
      onClose()
    } catch (error) {
      setApiError(extractApiError(error, 'Failed to save staff details.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title={isEdit ? 'Edit Staff Member' : 'Add Staff Member'}
      size="md"
      disabled={isSaving}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate className={APP_UI.modalFormCompact}>
        {apiError ? (
          <StatusBanner
            tone="error"
            title={isEdit ? 'Could not update staff' : 'Could not create staff'}
            message={apiError}
          />
        ) : null}

        <FormField
          id="staff-full-name"
          label="Full Name"
          value={form.fullName}
          onChange={handleFieldChange('fullName')}
          error={errors.fullName}
          required
          compact
          maxLength={120}
          inputRef={nameInputRef}
          disabled={isSaving}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            id="staff-mobile"
            label="Mobile Number"
            type="tel"
            inputMode="numeric"
            value={form.mobileNumber}
            onChange={handleFieldChange('mobileNumber')}
            error={errors.mobileNumber}
            required
            compact
            maxLength={14}
            disabled={isSaving}
          />

          <FormField
            id="staff-email"
            label="Email Address"
            type="email"
            value={form.email}
            onChange={handleFieldChange('email')}
            error={errors.email}
            required
            compact
            maxLength={150}
            disabled={isSaving}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="staff-role"
              className="text-xs font-medium text-[#111111]"
            >
              Role
              <span className="ml-1 text-[#6B7280]" aria-hidden="true">
                *
              </span>
            </label>
            <select
              id="staff-role"
              name="role"
              value={form.role}
              onChange={handleFieldChange('role')}
              disabled={isSaving}
              aria-invalid={errors.role ? 'true' : undefined}
              className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] transition-colors focus:border-[#111111] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F9FAFB] disabled:text-[#6B7280] ${
                errors.role ? 'border-[#111111]' : 'border-[#E5E7EB]'
              }`}
            >
              {roleOptions.length === 0 ? (
                <option value="">No active staff roles</option>
              ) : (
                roleOptions.map((roleOpt) => (
                  <option key={roleOpt.roleName} value={roleOpt.roleName}>
                    {roleOpt.roleName}
                  </option>
                ))
              )}
            </select>
            {errors.role ? (
              <p className="text-xs font-medium text-[#111111]">
                {errors.role}
              </p>
            ) : null}
          </div>

          <FormField
            id="staff-username"
            label="Username"
            value={form.username}
            onChange={handleFieldChange('username')}
            error={errors.username}
            required
            compact
            maxLength={50}
            autoComplete="off"
            disabled={isSaving}
          />
        </div>

        {!isEdit ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <PasswordField
              id="staff-password"
              label="Password"
              value={form.password}
              onChange={handleFieldChange('password')}
              error={errors.password}
              required
              compact
              autoComplete="new-password"
              disabled={isSaving}
            />

            <PasswordField
              id="staff-confirm-password"
              label="Confirm Password"
              value={form.confirmPassword}
              onChange={handleFieldChange('confirmPassword')}
              error={errors.confirmPassword}
              required
              compact
              autoComplete="new-password"
              disabled={isSaving}
            />
          </div>
        ) : isAdmin && staffSnapshot ? (
          <StaffPasswordSection
            staff={staffSnapshot}
            canManagePassword={!staffSnapshot.isPermanentAdmin}
            disabled={isSaving}
            onStaffUpdated={handlePasswordStaffUpdated}
          />
        ) : null}

        <div className={APP_UI.modalFooter}>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className={APP_UI.btnSecondary}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving || (!isEdit && roleOptions.length === 0)}
            className={APP_UI.btnPrimary}
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            <span>{isEdit ? 'Save Changes' : 'Create Staff'}</span>
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
