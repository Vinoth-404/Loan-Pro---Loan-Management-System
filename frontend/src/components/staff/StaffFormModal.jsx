import { useEffect, useRef, useState } from 'react'
import { Check, Copy, KeyRound, Loader2, RefreshCw } from 'lucide-react'
import { extractApiError } from '../../services/api'
import { generateStaffPassword } from '../../services/staffService'
import {
  evaluatePasswordStrength,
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
  if (!password) return 'Password is required.'
  return evaluatePasswordStrength(password).firstError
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
      forcePasswordChange: false,
      isGeneratedPassword: false,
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
    forcePasswordChange: false,
    isGeneratedPassword: false,
  }
}

export default function StaffFormModal({
  isOpen,
  mode,
  initialStaff = null,
  assignableRoles = [],
  onClose,
  onSave,
}) {
  const nameInputRef = useRef(null)
  const isEdit = mode === 'edit'

  const [form, setForm] = useState(() =>
    buildInitialForm(initialStaff, assignableRoles),
  )
  const [generatedPreview, setGeneratedPreview] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [errors, setErrors] = useState({})
  const [apiError, setApiError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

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
    setForm((prev) => ({
      ...prev,
      [key]: value,
      ...(key === 'password' ? { isGeneratedPassword: false } : {}),
    }))
    if (key === 'password') {
      setGeneratedPreview('')
      setCopied(false)
    }
    if (errors[key]) {
      setErrors((prev) => ({ ...prev, [key]: '' }))
    }
    if (apiError) setApiError('')
  }

  const handleGeneratePassword = async () => {
    if (isGenerating || isSaving) return
    setIsGenerating(true)
    setApiError('')
    setCopied(false)
    try {
      const data = await generateStaffPassword()
      const nextPwd = data.password || ''
      setForm((prev) => ({
        ...prev,
        password: nextPwd,
        confirmPassword: nextPwd,
        forcePasswordChange: true,
        isGeneratedPassword: true,
      }))
      setGeneratedPreview(nextPwd)
      setErrors((prev) => ({
        ...prev,
        password: '',
        confirmPassword: '',
      }))
    } catch (error) {
      setApiError(
        extractApiError(error, 'Failed to generate a temporary password.'),
      )
    } finally {
      setIsGenerating(false)
    }
  }

  const handleCopyGenerated = async () => {
    if (!generatedPreview) return
    try {
      await navigator.clipboard.writeText(generatedPreview)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setApiError('Unable to copy automatically. Copy the password manually.')
    }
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
        payload.forcePasswordChange = Boolean(form.forcePasswordChange)
        payload.isGeneratedPassword = Boolean(form.isGeneratedPassword)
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
          <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 text-[#111111]" aria-hidden="true" />
                <span className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                  Initial Login Credentials
                </span>
              </div>

              <button
                type="button"
                disabled={isGenerating || isSaving}
                onClick={handleGeneratePassword}
                className={APP_UI.rowBtn}
              >
                {isGenerating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : generatedPreview ? (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{generatedPreview ? 'Regenerate' : 'Generate Password'}</span>
              </button>
            </div>

            {generatedPreview ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#111111] bg-white px-3 py-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#6B7280]">
                    Generated Temporary Password (copy before saving)
                  </p>
                  <p className="truncate font-mono text-sm font-semibold text-[#111111]">
                    {generatedPreview}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyGenerated}
                  className={APP_UI.rowBtnPrimary}
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <PasswordField
                id="staff-password"
                label="Initial Password"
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

            <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-[#4B5563]">
              <input
                id="staff-force-password-change"
                type="checkbox"
                checked={Boolean(form.forcePasswordChange)}
                disabled={isSaving}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    forcePasswordChange: e.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-[#E5E7EB] accent-[#111111]"
              />
              <span>Require password change on first login</span>
            </label>
          </div>
        ) : (
          <p className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 text-xs text-[#6B7280]">
            Login passwords are protected. To issue a temporary password or reset credentials, open <span className="font-medium text-[#111111]">View Staff</span>.
          </p>
        )}

        <div className={APP_UI.modalFooter}>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving || isGenerating}
            className={APP_UI.btnSecondary}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving || isGenerating || (!isEdit && roleOptions.length === 0)}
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
