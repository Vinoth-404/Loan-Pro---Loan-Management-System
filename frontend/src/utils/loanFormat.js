const CURRENCY_LOCALES = {
  INR: 'en-IN',
  USD: 'en-US',
  EUR: 'en-IE',
  GBP: 'en-GB',
  AED: 'en-AE',
  SGD: 'en-SG',
}

const CURRENCY_SYMBOLS = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  AED: 'AED ',
  SGD: 'S$',
}

let activeBusinessSettings = {
  currency: 'INR',
  dateFormat: 'DD MMM YYYY',
  financialYear: 'April - March',
}

let activeNumberFormatter = createCurrencyFormatter('INR')

function createCurrencyFormatter(currency = 'INR') {
  const code = CURRENCY_LOCALES[currency] ? currency : 'INR'
  const locale = CURRENCY_LOCALES[code] || 'en-IN'
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: code,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function applyRuntimeBusinessSettings(nextSettings = {}) {
  const nextCurrency = nextSettings.currency || activeBusinessSettings.currency || 'INR'
  const nextDateFormat =
    nextSettings.dateFormat || activeBusinessSettings.dateFormat || 'DD MMM YYYY'
  const nextFinancialYear =
    nextSettings.financialYear ||
    activeBusinessSettings.financialYear ||
    'April - March'

  activeBusinessSettings = {
    currency: nextCurrency,
    dateFormat: nextDateFormat,
    financialYear: nextFinancialYear,
  }
  activeNumberFormatter = createCurrencyFormatter(nextCurrency)
}

export function getRuntimeBusinessSettings() {
  return { ...activeBusinessSettings }
}

export function getCurrencySymbol(currency = activeBusinessSettings.currency) {
  return CURRENCY_SYMBOLS[currency] || `${currency} `
}

export function formatCurrency(value) {
  return activeNumberFormatter.format(Number(value || 0))
}

export const INR_FORMATTER = {
  format(value) {
    return activeNumberFormatter.format(Number(value || 0))
  },
}

export const LOAN_STATUS_OPTIONS = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Disbursement Pending',
  'Disbursed',
  'Active',
  'Rejected',
  'Cancelled',
  'Closed',
]

function parseDateSafe(value) {
  if (!value) return null
  const str = String(value)
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (isoMatch) {
    return new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
  }
  const isoPrefixMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})T/)
  if (isoPrefixMatch) {
    const parsed = new Date(str)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  const date = new Date(str)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatLoanDate(value) {
  const date = parseDateSafe(value)
  if (!date) return '—'

  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const yyyy = String(date.getFullYear())

  switch (activeBusinessSettings.dateFormat) {
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`
    case 'MM/DD/YYYY':
      return `${mm}/${dd}/${yyyy}`
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`
    case 'DD MMM YYYY':
    default:
      return date.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
  }
}

export function formatReportInr(value) {
  return `₹${Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function formatReportDateDDMMYYYY(value) {
  const date = parseDateSafe(value)
  if (!date) return '—'
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const yyyy = String(date.getFullYear())
  return `${dd}-${mm}-${yyyy}`
}

export function formatReportDateTimeDDMMYYYY(value) {
  if (!value) return '—'
  if (/^\d{2}-\d{2}-\d{4},\s*\d{2}:\d{2}$/.test(String(value).trim())) {
    return String(value).trim()
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const yyyy = String(date.getFullYear())
  const hh = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return `${dd}-${mm}-${yyyy}, ${hh}:${min}`
}

export function formatLoanDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'

  const datePart = formatLoanDate(date)
  const timePart = date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  })
  return `${datePart}, ${timePart}`
}

export function getLoanStatusBadgeClass(status) {
  if (status === 'Active' || status === 'Disbursed') {
    return 'bg-[#111111] text-white'
  }
  if (
    status === 'Approved' ||
    status === 'Pending Approval' ||
    status === 'Disbursement Pending'
  ) {
    return 'border border-[#111111] bg-white text-[#111111]'
  }
  return 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
}

export function getScheduleStatusBadgeClass(status) {
  if (status === 'Paid' || status === 'Paid in Advance') {
    return 'bg-[#111111] text-white'
  }
  if (
    status === 'Due Today' ||
    status === 'Partial' ||
    status === 'Partially Paid' ||
    status === 'Overdue' ||
    status === 'Partially Paid Overdue'
  ) {
    return 'border border-[#111111] bg-white text-[#111111]'
  }
  return 'border border-[#E5E7EB] bg-[#FAFAFA] text-[#6B7280]'
}

export function getTodayInputDate() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const ALLOWED_UPLOAD_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
])

export function readFileAsUploadPayload(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No file selected.'))
      return
    }
    if (!ALLOWED_UPLOAD_MIME.has(file.type)) {
      reject(new Error('Only PDF, JPG, PNG, or WEBP files are supported.'))
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('File size must not exceed 5 MB.'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      resolve({
        fileName: file.name,
        dataUrl: reader.result,
      })
    }
    reader.onerror = () => reject(new Error('Unable to read selected file.'))
    reader.readAsDataURL(file)
  })
}

const TERMINAL_LOAN_STATUSES = new Set(['Rejected', 'Cancelled', 'Closed'])

/**
 * Merges a loan detail payload from an API mutation into existing page state.
 * Uses newly returned actorPermissions when present and preserves previously
 * loaded permissions when omitted by mutation endpoints.
 */
export function mergeLoanDetailState(previousDetail, nextResponse) {
  if (!nextResponse || typeof nextResponse !== 'object') {
    return previousDetail
  }

  const nextActorPermissions =
    nextResponse.actorPermissions !== undefined &&
    nextResponse.actorPermissions !== null
      ? nextResponse.actorPermissions
      : previousDetail?.actorPermissions

  return nextActorPermissions !== undefined
    ? { ...nextResponse, actorPermissions: nextActorPermissions }
    : nextResponse
}

/**
 * Returns true when the Manage Collector action should be shown for the current
 * loan detail state and permissions.
 */
export function canManageLoanCollector(detail) {
  if (!detail?.loan) return false
  if (!detail?.actorPermissions?.canManageCollector) return false
  return !TERMINAL_LOAN_STATUSES.has(detail.loan.status)
}
