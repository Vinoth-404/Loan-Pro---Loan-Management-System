import { useState } from 'react'
import { Loader2, Save, X } from 'lucide-react'
import { APP_UI } from '../ui/layoutTokens'
import StatusBanner from '../ui/StatusBanner'
import { extractApiError } from '../../services/api'

export default function CustomerSelfEditModal({
  isOpen,
  customer,
  onClose,
  onSave,
}) {
  const [form, setForm] = useState(() => ({
    email: customer?.email || '',
    doorNumber: customer?.doorNumber || '',
    street: customer?.street || '',
    areaVillage: customer?.areaVillage || '',
    city: customer?.city || '',
    district: customer?.district || '',
    state: customer?.state || '',
    pinCode: customer?.pinCode || '',
  }))
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  if (!isOpen || !customer) return null

  const updateField = (key, value) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    setIsSaving(true)
    setErrorMessage('')
    try {
      await onSave(form)
      onClose()
    } catch (err) {
      setErrorMessage(
        extractApiError(err, 'Unable to update your contact details.'),
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="self-edit-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-[#E5E7EB] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
          <div>
            <h3
              id="self-edit-modal-title"
              className="text-sm font-semibold text-[#111111]"
            >
              Edit Contact &amp; Address Details
            </h3>
            <p className="text-xs text-[#6B7280]">
              Name, mobile number, and KYC details can only be updated by staff.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#4B5563] hover:text-[#111111]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className={APP_UI.modalFormCompact}>
          {errorMessage ? (
            <StatusBanner
              tone="error"
              title="Validation Error"
              message={errorMessage}
            />
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={APP_UI.modalLabel}>Full Name (Read-only)</label>
              <input
                type="text"
                value={customer.fullName || ''}
                disabled
                className={APP_UI.modalInput}
              />
            </div>
            <div>
              <label className={APP_UI.modalLabel}>Mobile Number (Read-only)</label>
              <input
                type="text"
                value={customer.mobileNumber || ''}
                disabled
                className={APP_UI.modalInput}
              />
            </div>
          </div>

          <div>
            <label htmlFor="self-edit-email" className={APP_UI.modalLabel}>
              Email Address
            </label>
            <input
              id="self-edit-email"
              type="email"
              value={form.email}
              onChange={(e) => updateField('email', e.target.value)}
              placeholder="name@example.com"
              className={APP_UI.modalInput}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="self-edit-door" className={APP_UI.modalLabel}>
                Door Number
              </label>
              <input
                id="self-edit-door"
                type="text"
                value={form.doorNumber}
                onChange={(e) => updateField('doorNumber', e.target.value)}
                className={APP_UI.modalInput}
              />
            </div>
            <div>
              <label htmlFor="self-edit-street" className={APP_UI.modalLabel}>
                Street
              </label>
              <input
                id="self-edit-street"
                type="text"
                value={form.street}
                onChange={(e) => updateField('street', e.target.value)}
                className={APP_UI.modalInput}
              />
            </div>
            <div>
              <label htmlFor="self-edit-area" className={APP_UI.modalLabel}>
                Area / Village
              </label>
              <input
                id="self-edit-area"
                type="text"
                value={form.areaVillage}
                onChange={(e) => updateField('areaVillage', e.target.value)}
                className={APP_UI.modalInput}
              />
            </div>
            <div>
              <label htmlFor="self-edit-city" className={APP_UI.modalLabel}>
                City
              </label>
              <input
                id="self-edit-city"
                type="text"
                value={form.city}
                onChange={(e) => updateField('city', e.target.value)}
                className={APP_UI.modalInput}
              />
            </div>
            <div>
              <label htmlFor="self-edit-district" className={APP_UI.modalLabel}>
                District
              </label>
              <input
                id="self-edit-district"
                type="text"
                value={form.district}
                onChange={(e) => updateField('district', e.target.value)}
                className={APP_UI.modalInput}
              />
            </div>
            <div>
              <label htmlFor="self-edit-state" className={APP_UI.modalLabel}>
                State
              </label>
              <input
                id="self-edit-state"
                type="text"
                value={form.state}
                onChange={(e) => updateField('state', e.target.value)}
                className={APP_UI.modalInput}
              />
            </div>
            <div>
              <label htmlFor="self-edit-pin" className={APP_UI.modalLabel}>
                PIN Code
              </label>
              <input
                id="self-edit-pin"
                type="text"
                maxLength={6}
                value={form.pinCode}
                onChange={(e) => updateField('pinCode', e.target.value)}
                placeholder="6-digit PIN code"
                className={APP_UI.modalInput}
              />
            </div>
          </div>

          <div className={APP_UI.modalFooter}>
            <button
              type="button"
              onClick={onClose}
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className={APP_UI.btnPrimary}
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
