export const ALLOWED_KYC_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]

export const ALLOWED_AADHAAR_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
]

export const ALLOWED_CUSTOMER_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png']

export const MAX_KYC_FILE_BYTES = 5 * 1024 * 1024

export function normalizeKycFileMime(file) {
  const mime = String(file?.type || '').trim().toLowerCase()
  return mime === 'image/jpg' ? 'image/jpeg' : mime
}

export function validateKycFile(file) {
  if (!file) return 'Document file is required.'
  const mime = normalizeKycFileMime(file)
  if (!ALLOWED_KYC_MIME_TYPES.includes(mime)) {
    return 'Invalid file type. Allowed formats: JPG, PNG, WEBP, or PDF.'
  }
  if (file.size <= 0 || file.size > MAX_KYC_FILE_BYTES) {
    return 'File size must be 5 MB or smaller.'
  }
  return ''
}

export function validateAadhaarFile(file) {
  if (!file) return 'Aadhaar front-side document upload is required.'
  const mime = normalizeKycFileMime(file)
  if (!ALLOWED_AADHAAR_MIME_TYPES.includes(mime)) {
    return 'Aadhaar Card must be a PDF, JPG, JPEG, or PNG file.'
  }
  if (file.size <= 0 || file.size > MAX_KYC_FILE_BYTES) {
    return 'Aadhaar file size must be 5 MB or smaller.'
  }
  return ''
}

export function validateCustomerPhotoFile(file) {
  if (!file) return 'Customer photograph is required for Aadhaar KYC.'
  const mime = normalizeKycFileMime(file)
  if (!ALLOWED_CUSTOMER_PHOTO_MIME_TYPES.includes(mime)) {
    return 'Customer Photo must be a JPG, JPEG, or PNG file.'
  }
  if (file.size <= 0 || file.size > MAX_KYC_FILE_BYTES) {
    return 'Customer Photo size must be 5 MB or smaller.'
  }
  return ''
}

export function formatKycStatusLabel(status) {
  if (status === 'Verified') return 'Manually Verified'
  if (status === 'Rejected' || status === 'Failed') return 'Rejected'
  if (status === 'Not Submitted') return 'Not Submitted'
  return 'Pending Review'
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Failed to read selected file.'))
    reader.readAsDataURL(file)
  })
}

export function validateDocumentNumberForType(rawValue, docType) {
  const raw = String(rawValue || '').trim()
  if (!raw) {
    return `Document number is required${docType?.name ? ` for ${docType.name}` : ''}.`
  }

  const rule = docType?.rule
  if (!rule?.pattern) {
    return raw.length >= 3 && raw.length <= 50
      ? ''
      : 'Document number must be between 3 and 50 characters.'
  }

  let normalized = raw
  if (rule.normalizeMode === 'digits') {
    normalized = raw.replace(/[\s-]/g, '')
  } else if (rule.normalizeMode === 'upper_alnum') {
    normalized = raw.replace(/[\s-]/g, '').toUpperCase()
  } else if (rule.normalizeMode === 'upper_keep_dash') {
    normalized = raw.replace(/\s+/g, '').toUpperCase()
  } else {
    normalized = raw.replace(/\s+/g, ' ')
  }

  const regex = new RegExp(rule.pattern)
  return regex.test(normalized)
    ? ''
    : rule.errorMessage || 'Enter a valid document number.'
}
