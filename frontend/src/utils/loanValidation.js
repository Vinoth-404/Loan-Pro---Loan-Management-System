import { validateIndianMobile } from './authValidation'
import { validateDocumentNumberForType } from './kycValidation'

function isValidYmd(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str || '').trim())) return false
  const [y, m, d] = str.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  )
}

function parseStrictDecimal(rawValue, maxDecimals) {
  const str = String(rawValue ?? '').trim().replace(/,/g, '')
  if (!str) return { empty: true, valid: false }
  if (!/^-?\d+(?:\.\d+)?$/.test(str)) {
    return { empty: false, valid: false, reason: 'format' }
  }
  if (str.startsWith('-')) {
    return { empty: false, valid: false, reason: 'negative' }
  }
  const [, frac = ''] = str.split('.')
  if (frac.length > maxDecimals) {
    return { empty: false, valid: false, reason: 'decimals' }
  }
  const num = Number(str)
  if (!Number.isFinite(num)) {
    return { empty: false, valid: false, reason: 'format' }
  }
  return { empty: false, valid: true, value: num }
}

/**
 * Validate Loan Application form fields in strict top-to-bottom visual order.
 * Supports both 'submit' (full validation) and 'draft' (fields needed to save a draft).
 */
export function validateLoanForm(
  form,
  {
    intent = 'submit',
    isEdit = false,
    selectedCustomer = null,
    loanTypes = [],
    guarantorMode = 'optional',
    documentTypes = [],
    paymentMethods = [],
  },
) {
  const errors = {}
  const orderedKeys = []
  const isSubmit = intent === 'submit'

  const addError = (key, message) => {
    if (!errors[key]) {
      errors[key] = message
      orderedKeys.push(key)
    }
  }

  // 1. Customer Selection & Verified KYC check
  if (!isEdit) {
    if (!form.customerId || !selectedCustomer) {
      addError('customerId', 'Select a customer for this loan application.')
    } else if (selectedCustomer.kycStatus !== 'Verified') {
      addError(
        'customerId',
        'Loans can only be created for customers with Verified KYC status.',
      )
    }
  }

  // 2. Loan Terms & Fees
  if (loanTypes.length === 0) {
    addError(
      'loanTypeId',
      'Configure at least one active Loan Type in Master Data first.',
    )
  } else if (!form.loanTypeId) {
    addError('loanTypeId', 'Loan Type is required.')
  }

  const principalCheck = parseStrictDecimal(form.principalAmount, 2)
  if (principalCheck.empty) {
    addError('principalAmount', 'Principal Amount is required.')
  } else if (!principalCheck.valid || principalCheck.value <= 0) {
    addError(
      'principalAmount',
      principalCheck.reason === 'decimals'
        ? 'Principal Amount supports at most 2 decimal places.'
        : 'Principal Amount must be greater than zero.',
    )
  }

  if (!['Flat', 'Reducing Balance'].includes(form.interestType)) {
    addError('interestType', 'Select a valid Interest Type.')
  }

  const rateCheck = parseStrictDecimal(form.interestRate, 4)
  if (rateCheck.empty) {
    addError('interestRate', 'Interest Rate is required.')
  } else if (!rateCheck.valid || rateCheck.value > 1000) {
    addError(
      'interestRate',
      rateCheck.reason === 'decimals'
        ? 'Interest Rate supports at most 4 decimal places.'
        : 'Enter a valid non-negative Interest Rate (0–1000%).',
    )
  }

  if (!['Daily', 'Monthly', 'Yearly'].includes(form.interestRatePeriod)) {
    addError('interestRatePeriod', 'Select a valid Interest Rate Period.')
  }

  if (!form.repaymentFrequencyId) {
    addError('repaymentFrequencyId', 'Repayment Frequency is required.')
  }

  const tenureNum = Number(form.loanTenure)
  if (
    String(form.loanTenure ?? '').trim() === '' ||
    !Number.isInteger(tenureNum) ||
    tenureNum < 1 ||
    tenureNum > 3650
  ) {
    addError(
      'loanTenure',
      'Loan Tenure must be a whole number between 1 and 3650.',
    )
  }

  const installmentsNum = Number(form.numberOfInstallments)
  if (
    String(form.numberOfInstallments ?? '').trim() === '' ||
    !Number.isInteger(installmentsNum) ||
    installmentsNum < 1 ||
    installmentsNum > 3650
  ) {
    addError(
      'numberOfInstallments',
      'Number of Installments must be a whole number between 1 and 3650.',
    )
  }

  const startValid = isValidYmd(form.loanStartDate)
  if (!form.loanStartDate || !startValid) {
    addError('loanStartDate', 'Enter a valid Loan Start Date.')
  }

  const firstRepayValid = isValidYmd(form.firstRepaymentDate)
  if (!form.firstRepaymentDate || !firstRepayValid) {
    addError('firstRepaymentDate', 'Enter a valid First Repayment Date.')
  } else if (startValid && form.firstRepaymentDate < form.loanStartDate) {
    addError(
      'firstRepaymentDate',
      'First Repayment Date cannot be earlier than Loan Start Date.',
    )
  }

  const feeDecimals = form.processingFeeType === 'flat' ? 2 : 4
  const feeRaw =
    String(form.processingFeeRate ?? '').trim() === ''
      ? '0'
      : form.processingFeeRate
  const feeCheck = parseStrictDecimal(feeRaw, feeDecimals)
  if (!feeCheck.valid) {
    addError('processingFeeRate', 'Enter a valid non-negative Processing Fee.')
  } else if (form.processingFeeType === 'percentage' && feeCheck.value > 100) {
    addError('processingFeeRate', 'Processing fee percentage cannot exceed 100%.')
  } else if (principalCheck.valid && principalCheck.value > 0) {
    const computedFee =
      form.processingFeeType === 'flat'
        ? feeCheck.value
        : (principalCheck.value * feeCheck.value) / 100
    if (computedFee >= principalCheck.value) {
      addError(
        'processingFeeRate',
        'Processing fee must be less than Principal Amount.',
      )
    }
  }

  if (form.lateFeeType !== 'none') {
    const lateDecimals = form.lateFeeType === 'flat' ? 2 : 4
    const lateRaw =
      String(form.lateFeeValue ?? '').trim() === '' ? '0' : form.lateFeeValue
    const lateCheck = parseStrictDecimal(lateRaw, lateDecimals)
    if (!lateCheck.valid) {
      addError('lateFeeValue', 'Enter a valid non-negative Late Fee.')
    } else if (form.lateFeeType === 'percentage' && lateCheck.value > 100) {
      addError('lateFeeValue', 'Late fee percentage cannot exceed 100%.')
    }
  }

  // 3. Guarantor Details (required under mandatory policy, or validated when partially filled)
  if (guarantorMode !== 'not_required') {
    const g = form.guarantor || {}
    const hasName = Boolean(g.fullName?.trim())
    const hasMobile = Boolean(g.mobileNumber?.trim())
    const hasRel = Boolean(g.relationship?.trim())
    const hasExtra = Boolean(
      g.address?.trim() || g.idDocumentNumber?.trim(),
    )
    const shouldValidateGuarantor =
      guarantorMode === 'mandatory' ||
      hasName ||
      hasMobile ||
      hasRel ||
      hasExtra

    if (shouldValidateGuarantor) {
      if (!hasName || g.fullName.trim().length < 2) {
        addError(
          'guarantor.fullName',
          'Guarantor Full Name is required (at least 2 characters).',
        )
      }
      const mobileErr = validateIndianMobile(g.mobileNumber)
      if (mobileErr) {
        addError('guarantor.mobileNumber', mobileErr)
      }
      if (!hasRel || g.relationship.trim().length < 2) {
        addError(
          'guarantor.relationship',
          'Guarantor Relationship is required.',
        )
      }
      if (g.idDocumentNumber?.trim() && g.idDocumentTypeId) {
        const docType = documentTypes.find(
          (dt) => String(dt.id) === String(g.idDocumentTypeId),
        )
        if (docType) {
          const docErr = validateDocumentNumberForType(
            g.idDocumentNumber,
            docType,
          )
          if (docErr) {
            addError('guarantor.idDocumentNumber', docErr)
          }
        }
      }
    }
  }

  // 4. Collateral / Security rows (only validated when user adds a security row)
  ;(form.collaterals || []).forEach((col, idx) => {
    const typeTrimmed = String(col.securityType || '').trim()
    if (!typeTrimmed || typeTrimmed.length < 2) {
      addError(
        `collateral.${idx}.securityType`,
        'Security Type is required (at least 2 characters).',
      )
    }

    const valCheck = parseStrictDecimal(col.estimatedValue, 2)
    if (valCheck.empty) {
      addError(
        `collateral.${idx}.estimatedValue`,
        'Estimated Value is required.',
      )
    } else if (!valCheck.valid) {
      addError(
        `collateral.${idx}.estimatedValue`,
        'Enter a valid non-negative Estimated Value.',
      )
    }
  })

  // 5. Disbursement Method (mandatory on Submit for Approval; optional on Save as Draft)
  if (
    isSubmit &&
    paymentMethods.length > 0 &&
    !form.preferredDisbursementMethodId
  ) {
    addError(
      'preferredDisbursementMethodId',
      'Select a Disbursement Method.',
    )
  }

  return {
    isValid: orderedKeys.length === 0,
    errors,
    firstInvalidKey: orderedKeys[0] || null,
  }
}
