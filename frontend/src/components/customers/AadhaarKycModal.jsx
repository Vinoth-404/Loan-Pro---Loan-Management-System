import { useState } from 'react'
import { Loader2, ShieldCheck } from 'lucide-react'
import { extractApiError } from '../../services/api'
import { MAX_KYC_FILE_BYTES, readFileAsDataUrl } from '../../utils/kycValidation'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

const ALLOWED_AADHAAR_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png']

function validateSelectedFile(file, allowedMimes, allowedLabel, fieldLabel) {
  if (!file) return `${fieldLabel} is required.`
  const mime = file.type === 'image/jpg' ? 'image/jpeg' : file.type
  if (!allowedMimes.includes(mime)) {
    return `${fieldLabel} must be ${allowedLabel}.`
  }
  if (file.size <= 0 || file.size > MAX_KYC_FILE_BYTES) {
    return `${fieldLabel} size must be 5 MB or smaller.`
  }
  return ''
}

export default function AadhaarKycModal({
  isOpen,
  customerName,
  onClose,
  onSubmit,
}) {
  const [aadhaarFile, setAadhaarFile] = useState(null)
  const [customerPhoto, setCustomerPhoto] = useState(null)
  const [consentAccepted, setConsentAccepted] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  if (!isOpen) return null

  const handleAadhaarFileChange = (e) => {
    const file = e.target.files?.[0] || null
    setErrorMessage('')
    if (!file) {
      setAadhaarFile(null)
      return
    }
    const err = validateSelectedFile(
      file,
      ALLOWED_AADHAAR_TYPES,
      'PDF, JPG, JPEG, or PNG',
      'Aadhaar Card',
    )
    if (err) {
      setAadhaarFile(null)
      setErrorMessage(err)
      return
    }
    setAadhaarFile(file)
  }

  const handleCustomerPhotoChange = (e) => {
    const file = e.target.files?.[0] || null
    setErrorMessage('')
    if (!file) {
      setCustomerPhoto(null)
      return
    }
    const err = validateSelectedFile(
      file,
      ALLOWED_PHOTO_TYPES,
      'JPG, JPEG, or PNG',
      'Customer Photo',
    )
    if (err) {
      setCustomerPhoto(null)
      setErrorMessage(err)
      return
    }
    setCustomerPhoto(file)
  }

  const handleFormSubmit = async (e) => {
    e.preventDefault()
    if (isSubmitting) return
    setErrorMessage('')

    const aadhaarErr = validateSelectedFile(
      aadhaarFile,
      ALLOWED_AADHAAR_TYPES,
      'PDF, JPG, JPEG, or PNG',
      'Aadhaar Card',
    )
    if (aadhaarErr) {
      setErrorMessage(aadhaarErr)
      return
    }

    if (customerPhoto) {
      const photoErr = validateSelectedFile(
        customerPhoto,
        ALLOWED_PHOTO_TYPES,
        'JPG, JPEG, or PNG',
        'Customer Photo',
      )
      if (photoErr) {
        setErrorMessage(photoErr)
        return
      }
    }

    if (!consentAccepted) {
      setErrorMessage(
        'Customer consent is required before submitting Aadhaar KYC.',
      )
      return
    }

    setIsSubmitting(true)
    try {
      const [aadhaarDataUrl, photoDataUrl] = await Promise.all([
        readFileAsDataUrl(aadhaarFile),
        customerPhoto ? readFileAsDataUrl(customerPhoto) : Promise.resolve(null),
      ])

      await onSubmit({
        consentAccepted: true,
        aadhaarFile: {
          fileName: aadhaarFile.name,
          mimeType:
            aadhaarFile.type === 'image/jpg' ? 'image/jpeg' : aadhaarFile.type,
          dataUrl: aadhaarDataUrl,
        },
        ...(customerPhoto && photoDataUrl
          ? {
              customerPhoto: {
                fileName: customerPhoto.name,
                mimeType:
                  customerPhoto.type === 'image/jpg'
                    ? 'image/jpeg'
                    : customerPhoto.type,
                dataUrl: photoDataUrl,
              },
            }
          : {}),
      })
      onClose()
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Unable to complete Aadhaar KYC verification.'),
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Aadhaar KYC Verification"
      subtitle={
        customerName
          ? `Upload Aadhaar document and customer photograph for ${customerName}.`
          : 'Upload Aadhaar document and customer photograph.'
      }
      size="md"
      disabled={isSubmitting}
      closeLabel="Close Aadhaar KYC modal"
      onClose={onClose}
    >
      <form
        onSubmit={handleFormSubmit}
        noValidate
        className={APP_UI.modalFormCompact}
      >
        {errorMessage ? (
          <StatusBanner tone="error" message={errorMessage} />
        ) : null}

        {isSubmitting ? (
          <StatusBanner
            tone="info"
            title="Processing upload"
            message="Checking uploaded Aadhaar document and customer photo..."
          />
        ) : null}

        <div>
          <label htmlFor="aadhaar-kyc-doc" className={APP_UI.modalLabel}>
            Aadhaar Card (PDF, JPG, JPEG, PNG){' '}
            <span className="text-[#6B7280]" aria-hidden="true">
              *
            </span>
          </label>
          <input
            id="aadhaar-kyc-doc"
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            disabled={isSubmitting}
            onChange={handleAadhaarFileChange}
            className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-2.5 file:rounded file:border-0 file:bg-[#111111] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white"
          />
          {aadhaarFile ? (
            <p className="mt-1 text-[11px] text-[#6B7280]">
              Selected: {aadhaarFile.name} (
              {Math.max(1, Math.round(aadhaarFile.size / 1024))} KB)
            </p>
          ) : null}
        </div>

        <div>
          <label htmlFor="aadhaar-kyc-photo" className={APP_UI.modalLabel}>
            Customer Photo (JPG, JPEG, PNG — Optional)
          </label>
          <input
            id="aadhaar-kyc-photo"
            type="file"
            accept=".jpg,.jpeg,.png,image/jpeg,image/png"
            disabled={isSubmitting}
            onChange={handleCustomerPhotoChange}
            className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-2.5 file:rounded file:border-0 file:bg-[#111111] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white"
          />
          {customerPhoto ? (
            <p className="mt-1 text-[11px] text-[#6B7280]">
              Selected: {customerPhoto.name} (
              {Math.max(1, Math.round(customerPhoto.size / 1024))} KB)
            </p>
          ) : null}
        </div>

        <label className="flex items-start gap-2.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3 text-xs text-[#4B5563]">
          <input
            id="aadhaar-kyc-consent"
            type="checkbox"
            checked={consentAccepted}
            disabled={isSubmitting}
            onChange={(e) => setConsentAccepted(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#D1D5DB] accent-[#111111]"
          />
          <span>
            Customer consents to Aadhaar document and photo verification
            against their profile.
          </span>
        </label>

        <div className={APP_UI.modalFooter}>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className={APP_UI.btnSecondary}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className={APP_UI.btnPrimary}
          >
            {isSubmitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {isSubmitting ? 'Submitting...' : 'Submit Aadhaar KYC'}
            </span>
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
