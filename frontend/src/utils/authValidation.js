export function validateRequired(value, label) {
  if (!value || !value.trim()) {
    return `${label} is required.`
  }
  return ''
}

export function validateFullName(value) {
  const required = validateRequired(value, 'Full name')
  if (required) return required
  if (value.trim().length < 2) {
    return 'Full name must be at least 2 characters.'
  }
  return ''
}

export function validateUsername(value) {
  const required = validateRequired(value, 'Username')
  if (required) return required
  const trimmed = value.trim()
  if (!/^[a-zA-Z0-9._-]{3,30}$/.test(trimmed)) {
    return 'Username must be 3–30 characters (letters, numbers, ".", "_", or "-").'
  }
  return ''
}

/**
 * Normalize and validate Indian mobile numbers:
 * accepts 10 digits starting with 6-9, with optional +91 / 91 / 0 prefix.
 */
export function normalizeIndianMobile(value) {
  const stripped = (value || '').replace(/[\s()-]/g, '')
  if (stripped.startsWith('+91')) return stripped.slice(3)
  if (stripped.startsWith('91') && stripped.length === 12) return stripped.slice(2)
  if (stripped.startsWith('0') && stripped.length === 11) return stripped.slice(1)
  return stripped
}

export function validateIndianMobile(value) {
  const required = validateRequired(value, 'Mobile number')
  if (required) return required
  const normalized = normalizeIndianMobile(value)
  if (!/^[6-9]\d{9}$/.test(normalized)) {
    return 'Enter a valid 10-digit Indian mobile number (starts with 6–9).'
  }
  return ''
}

export function detectAccountIdentifierType(value) {
  const trimmed = (value || '').trim()
  if (!trimmed) return null
  return /^[+\d][\d\s()-]*$/.test(trimmed) ? 'mobile' : 'username'
}

export function validateAccountIdentifier(value) {
  const required = validateRequired(value, 'Username or mobile number')
  if (required) return required
  const trimmed = value.trim()
  if (detectAccountIdentifierType(trimmed) === 'mobile') {
    const digitsOnly = trimmed.replace(/[\s()-]/g, '')
    if (!/^[6-9]\d{9}$/.test(digitsOnly)) {
      return 'Enter a valid 10-digit Indian mobile number (starts with 6–9).'
    }
    return ''
  }
  return validateUsername(trimmed)
}

export function validatePassword(value, label = 'Password') {
  if (!value) {
    return `${label} is required.`
  }
  if (value.length < 8) {
    return `${label} must be at least 8 characters.`
  }
  return ''
}

export function validateConfirmPassword(
  password,
  confirmPassword,
  label = 'Confirm password'
) {
  if (!confirmPassword) {
    return `${label} is required.`
  }
  if (password !== confirmPassword) {
    return 'Passwords do not match.'
  }
  return ''
}

export function validateOtp(value) {
  const required = validateRequired(value, 'OTP code')
  if (required) return required
  if (!/^\d{6}$/.test(value.trim())) {
    return 'Enter the 6-digit OTP code.'
  }
  return ''
}

export const ACCEPTED_LOGO_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
]
export const MAX_LOGO_SIZE_BYTES = 2 * 1024 * 1024 // 2 MB

export function validateCompanyName(value) {
  const required = validateRequired(value, 'Finance company name')
  if (required) return required
  if (value.trim().length < 2) {
    return 'Finance company name must be at least 2 characters.'
  }
  return ''
}

export function validateCompanyAddress(value) {
  const required = validateRequired(value, 'Company address')
  if (required) return required
  if (value.trim().length < 5) {
    return 'Company address must be at least 5 characters.'
  }
  return ''
}

export function validateLogoFile(file) {
  if (!file) return ''
  if (!ACCEPTED_LOGO_MIME_TYPES.includes(file.type)) {
    return 'Invalid file type. Upload a PNG, JPG, WEBP, or SVG image.'
  }
  if (file.size > MAX_LOGO_SIZE_BYTES) {
    return 'Logo file size must be 2 MB or smaller.'
  }
  return ''
}

export const STRONG_PASSWORD_RULES = [
  {
    key: 'minLength',
    label: 'At least 8 characters',
    message: 'Password must be at least 8 characters.',
    test: (val) => val.length >= 8,
  },
  {
    key: 'uppercase',
    label: 'At least one uppercase letter (A–Z)',
    message: 'Password must include at least one uppercase letter.',
    test: (val) => /[A-Z]/.test(val),
  },
  {
    key: 'lowercase',
    label: 'At least one lowercase letter (a–z)',
    message: 'Password must include at least one lowercase letter.',
    test: (val) => /[a-z]/.test(val),
  },
  {
    key: 'number',
    label: 'At least one number (0–9)',
    message: 'Password must include at least one number.',
    test: (val) => /\d/.test(val),
  },
  {
    key: 'special',
    label: 'At least one special character (!@#$...)',
    message: 'Password must include at least one special character.',
    test: (val) => /[^A-Za-z0-9]/.test(val),
  },
]

export function evaluatePasswordStrength(password = '') {
  const checks = STRONG_PASSWORD_RULES.map((rule) => ({
    key: rule.key,
    label: rule.label,
    message: rule.message,
    passed: rule.test(password),
  }))

  const passedCount = checks.filter((c) => c.passed).length
  const firstFailed = checks.find((c) => !c.passed)

  let strengthLabel = 'Empty'
  if (password.length > 0) {
    if (passedCount <= 2) strengthLabel = 'Weak'
    else if (passedCount === 3) strengthLabel = 'Fair'
    else if (passedCount === 4) strengthLabel = 'Good'
    else strengthLabel = 'Strong'
  }

  return {
    checks,
    passedCount,
    totalRules: checks.length,
    strengthLabel,
    isValid: passedCount === checks.length,
    firstError: !password
      ? 'New password is required.'
      : firstFailed
        ? firstFailed.message
        : '',
  }
}
