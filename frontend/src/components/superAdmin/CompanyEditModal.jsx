import { useState } from 'react'
import { Loader2, Save } from 'lucide-react'
import FormField from '../ui/FormField'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import { APP_UI } from '../ui/layoutTokens'
import {
  validateCompanyName,
  validateFullName,
  validateIndianMobile,
} from '../../utils/authValidation'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validateOptionalEmail(value, label) {
  const trimmed = String(value || '').trim()
  if (!trimmed) return ''
  if (trimmed.length > 150 || !EMAIL_REGEX.test(trimmed)) {
    return `Enter a valid ${label}.`
  }
  return ''
}

export default function CompanyEditModal({
  isOpen,
  company,
  onSave,
  onClose,
}) {
  const [form, setForm] = useState(() => ({
    companyName: company?.companyName || '',
    companyMobileNumber: company?.mobileNumber || '',
    companyEmail: company?.email || '',
    adminFullName: company?.primaryAdmin?.fullName || '',
    adminMobileNumber: company?.primaryAdmin?.mobileNumber || '',
    adminEmail: company?.primaryAdmin?.email || '',
  }))
  const [errors, setErrors] = useState({})
  const [apiError, setApiError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleChange = (field) => (event) => {
    const val = event.target.value
    setForm((prev) => ({ ...prev, [field]: val }))
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: '' }))
    }
  }

  const validate = () => {
    const nextErrors = {
      companyName: validateCompanyName(form.companyName),
      companyMobileNumber: validateIndianMobile(form.companyMobileNumber),
      companyEmail: validateOptionalEmail(
        form.companyEmail,
        'company email address'
      ),
      adminFullName: validateFullName(form.adminFullName),
      adminMobileNumber: validateIndianMobile(form.adminMobileNumber),
      adminEmail: validateOptionalEmail(
        form.adminEmail,
        'registered Admin email address'
      ),
    }
    setErrors(nextErrors)
    return Object.values(nextErrors).every((msg) => !msg)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSaving || !company) return
    setApiError('')
    if (!validate()) return

    setIsSaving(true)
    try {
      await onSave(company.id, {
        companyName: form.companyName.trim(),
        companyMobileNumber: form.companyMobileNumber.trim(),
        companyEmail: form.companyEmail.trim(),
        adminFullName: form.adminFullName.trim(),
        adminMobileNumber: form.adminMobileNumber.trim(),
        adminEmail: form.adminEmail.trim(),
      })
      onClose()
    } catch (err) {
      setApiError(
        err?.response?.data?.message ||
          err?.message ||
          'Unable to update company details.'
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Edit Company"
      subtitle={company ? `Update ${company.companyName} and registered Admin details` : ''}
      size="md"
      disabled={isSaving}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 p-6">
        {apiError ? (
          <StatusBanner
            tone="error"
            title="Update failed"
            message={apiError}
          />
        ) : null}

        <FormField
          id="sa-edit-company-name"
          name="companyName"
          label="Company Name"
          value={form.companyName}
          onChange={handleChange('companyName')}
          error={errors.companyName}
          required
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            id="sa-edit-company-mobile"
            name="companyMobileNumber"
            label="Company Contact Number"
            value={form.companyMobileNumber}
            onChange={handleChange('companyMobileNumber')}
            error={errors.companyMobileNumber}
            required
          />
          <FormField
            id="sa-edit-company-email"
            name="companyEmail"
            label="Company Email"
            type="email"
            value={form.companyEmail}
            onChange={handleChange('companyEmail')}
            error={errors.companyEmail}
          />
        </div>

        <div className="border-t border-[#E5E7EB] pt-3">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Registered Admin
          </p>
          <div className="flex flex-col gap-4">
            <FormField
              id="sa-edit-admin-name"
              name="adminFullName"
              label="Registered Admin Full Name"
              value={form.adminFullName}
              onChange={handleChange('adminFullName')}
              error={errors.adminFullName}
              required
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                id="sa-edit-admin-mobile"
                name="adminMobileNumber"
                label="Registered Admin Mobile Number"
                value={form.adminMobileNumber}
                onChange={handleChange('adminMobileNumber')}
                error={errors.adminMobileNumber}
                required
              />
              <FormField
                id="sa-edit-admin-email"
                name="adminEmail"
                label="Registered Admin Email"
                type="email"
                value={form.adminEmail}
                onChange={handleChange('adminEmail')}
                error={errors.adminEmail}
              />
            </div>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className={APP_UI.btnSecondary}
          >
            Cancel
          </button>
          <button type="submit" disabled={isSaving} className={APP_UI.btnPrimary}>
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isSaving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
