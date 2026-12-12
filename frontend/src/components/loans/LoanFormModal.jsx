import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  Calendar,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import StatusBanner from '../ui/StatusBanner'
import { extractApiError } from '../../services/api'
import {
  previewLoanSchedule,
  searchLoanCustomers,
} from '../../services/loanService'
import {
  formatLoanDate,
  getTodayInputDate,
  INR_FORMATTER,
  readFileAsUploadPayload,
} from '../../utils/loanFormat'
import { validateLoanForm } from '../../utils/loanValidation'

function FieldError({ message }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs font-medium text-red-600">
      {message}
    </p>
  )
}

function getBorderClass(hasError) {
  return hasError
    ? 'border-red-600 focus:border-red-600'
    : 'border-[#E5E7EB] focus:border-[#111111]'
}

function createInitialFormState(metadata, existingLoan) {
  const loanConfig = metadata?.loanConfig || {}
  const loanTypes = metadata?.loanTypes || []
  const interestTypes = metadata?.interestTypes || []
  const frequencies = metadata?.repaymentFrequencies || []
  const paymentMethods = metadata?.paymentMethods || []
  const docTypes = metadata?.documentTypes || []

  if (existingLoan?.loan) {
    const l = existingLoan.loan
    const g = existingLoan.guarantors?.[0]
    return {
      customerId: String(l.customerId),
      loanTypeId: String(l.loanTypeId),
      principalAmount: String(l.principalAmount),
      interestType: l.interestType,
      interestTypeId: l.interestTypeId ? String(l.interestTypeId) : '',
      interestRate: String(l.interestRate),
      interestRatePeriod: l.interestRatePeriod || 'Yearly',
      repaymentFrequencyId: String(l.repaymentFrequencyId),
      loanTenure: String(l.loanTenure),
      numberOfInstallments: String(l.numberOfInstallments),
      loanStartDate: l.loanStartDate || getTodayInputDate(),
      firstRepaymentDate: l.firstRepaymentDate || getTodayInputDate(),
      processingFeeType: l.processingFeeType || 'percentage',
      processingFeeRate: String(l.processingFeeRate ?? '0'),
      lateFeeType: l.lateFeeType || 'none',
      lateFeeValue: String(l.lateFeeValue ?? '0'),
      preferredDisbursementMethodId: l.preferredDisbursementMethodId
        ? String(l.preferredDisbursementMethodId)
        : '',
      assignedCollectorId: l.assignedCollectorId
        ? String(l.assignedCollectorId)
        : '',
      guarantor: {
        fullName: g?.fullName || '',
        mobileNumber: g?.mobileNumber || '',
        relationship: g?.relationship || '',
        address: g?.address || '',
        idDocumentTypeId: g?.idDocumentTypeId
          ? String(g.idDocumentTypeId)
          : docTypes[0]?.id
            ? String(docTypes[0].id)
            : '',
        idDocumentNumber: g?.idNumberDecrypted || '',
      },
      collaterals: [],
    }
  }

  const today = getTodayInputDate()
  const defaultLoanType = loanTypes[0] || null
  const defaultInterest =
    interestTypes.find((i) => i.id === defaultLoanType?.defaultInterestTypeId) ||
    interestTypes[0]
  const defaultFreq =
    frequencies.find(
      (f) => f.id === defaultLoanType?.defaultRepaymentFrequencyId,
    ) ||
    frequencies.find((f) => f.code === 'MONTHLY') ||
    frequencies[0]

  return {
    customerId: '',
    loanTypeId: defaultLoanType ? String(defaultLoanType.id) : '',
    principalAmount: '',
    interestType:
      defaultInterest?.code === 'REDUCING_BALANCE'
        ? 'Reducing Balance'
        : 'Flat',
    interestTypeId: defaultInterest ? String(defaultInterest.id) : '',
    interestRate: '',
    interestRatePeriod: 'Yearly',
    repaymentFrequencyId: defaultFreq ? String(defaultFreq.id) : '',
    loanTenure: '12',
    numberOfInstallments: '12',
    loanStartDate: today,
    firstRepaymentDate: today,
    processingFeeType: loanConfig.processingFeeType || 'percentage',
    processingFeeRate: String(loanConfig.processingFeeValue ?? '0.00'),
    lateFeeType: loanConfig.lateFeeType || 'none',
    lateFeeValue: String(loanConfig.lateFeeValue ?? '0.00'),
    preferredDisbursementMethodId: paymentMethods[0]?.id
      ? String(paymentMethods[0].id)
      : '',
    assignedCollectorId: '',
    guarantor: {
      fullName: '',
      mobileNumber: '',
      relationship: '',
      address: '',
      idDocumentTypeId: docTypes[0]?.id ? String(docTypes[0].id) : '',
      idDocumentNumber: '',
    },
    collaterals: [],
  }
}

export default function LoanFormModal({
  isOpen,
  mode = 'create',
  existingLoan = null,
  metadata,
  onClose,
  onSave,
}) {
  const dialogRef = useRef(null)
  const fieldRefs = useRef({})
  const titleId = useId()
  const isEdit = mode === 'edit'

  const [form, setForm] = useState(() =>
    createInitialFormState(metadata, existingLoan),
  )
  const [customerSearch, setCustomerSearch] = useState('')
  const [customerOptions, setCustomerOptions] = useState([])
  const [selectedCustomer, setSelectedCustomer] = useState(
    existingLoan?.loan
      ? {
          id: existingLoan.loan.customerId,
          customerCode: existingLoan.loan.customerCode,
          fullName: existingLoan.loan.customerName,
          mobileNumber: existingLoan.loan.customerMobile,
          kycStatus: existingLoan.loan.customerKycStatus,
        }
      : null,
  )
  const [isSearchingCustomers, setIsSearchingCustomers] = useState(false)

  const [preview, setPreview] = useState(null)
  const [previewError, setPreviewError] = useState('')
  const [isPreviewLoading, setIsPreviewLoading] = useState(false)
  const [showScheduleRows, setShowScheduleRows] = useState(false)

  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [submittingMode, setSubmittingMode] = useState(null)
  const isSubmitting = submittingMode !== null

  const loanConfig = metadata?.loanConfig || { guarantorMode: 'optional' }
  const loanTypes = useMemo(() => metadata?.loanTypes || [], [metadata])
  const interestTypes = useMemo(() => metadata?.interestTypes || [], [metadata])
  const frequencies = useMemo(
    () => metadata?.repaymentFrequencies || [],
    [metadata],
  )
  const paymentMethods = useMemo(
    () => metadata?.paymentMethods || [],
    [metadata],
  )
  const docTypes = useMemo(() => metadata?.documentTypes || [], [metadata])
  const collectors = useMemo(() => metadata?.collectors || [], [metadata])

  const appliedDefaultsRef = useRef({
    loanType: !isEdit && Boolean((metadata?.loanTypes || []).length),
    frequency: !isEdit && Boolean((metadata?.repaymentFrequencies || []).length),
    paymentMethod: !isEdit && Boolean((metadata?.paymentMethods || []).length),
    docType: !isEdit && Boolean((metadata?.documentTypes || []).length),
  })

  // Sync default metadata options if the modal opens while listLoans metadata is still loading
  useEffect(() => {
    if (!isOpen || isEdit) return
    const flags = appliedDefaultsRef.current
    const needsLoanType = !flags.loanType && loanTypes.length > 0
    const needsFreq = !flags.frequency && frequencies.length > 0
    const needsPm = !flags.paymentMethod && paymentMethods.length > 0
    const needsDoc = !flags.docType && docTypes.length > 0
    if (!needsLoanType && !needsFreq && !needsPm && !needsDoc) return

    setForm((prev) => {
      const next = { ...prev }
      let changed = false

      if (needsLoanType) {
        flags.loanType = true
        const defaultLt = loanTypes[0]
        if (!next.loanTypeId && defaultLt) {
          next.loanTypeId = String(defaultLt.id)
          const matchedInt =
            interestTypes.find(
              (i) => i.id === defaultLt.defaultInterestTypeId,
            ) || interestTypes[0]
          if (!next.interestTypeId && matchedInt) {
            next.interestTypeId = String(matchedInt.id)
            next.interestType =
              matchedInt.code === 'REDUCING_BALANCE'
                ? 'Reducing Balance'
                : 'Flat'
          }
          const matchedFreq =
            frequencies.find(
              (f) => f.id === defaultLt.defaultRepaymentFrequencyId,
            ) ||
            frequencies.find((f) => f.code === 'MONTHLY') ||
            frequencies[0]
          if (!next.repaymentFrequencyId && matchedFreq) {
            next.repaymentFrequencyId = String(matchedFreq.id)
            flags.frequency = true
          }
          changed = true
        }
      }

      if (needsFreq) {
        flags.frequency = true
        const defaultFreq =
          frequencies.find((f) => f.code === 'MONTHLY') || frequencies[0]
        if (!next.repaymentFrequencyId && defaultFreq) {
          next.repaymentFrequencyId = String(defaultFreq.id)
          changed = true
        }
      }

      if (needsPm) {
        flags.paymentMethod = true
        if (!next.preferredDisbursementMethodId && paymentMethods[0]) {
          next.preferredDisbursementMethodId = String(paymentMethods[0].id)
          changed = true
        }
      }

      if (needsDoc) {
        flags.docType = true
        if (!next.guarantor.idDocumentTypeId && docTypes[0]) {
          next.guarantor = {
            ...next.guarantor,
            idDocumentTypeId: String(docTypes[0].id),
          }
          changed = true
        }
      }

      return changed ? next : prev
    })
  }, [isOpen, isEdit, loanTypes, interestTypes, frequencies, paymentMethods, docTypes])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (isOpen) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen || isEdit) return undefined
    let active = true
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setIsSearchingCustomers(true)
      searchLoanCustomers(customerSearch.trim(), controller.signal)
        .then((items) => {
          if (active) setCustomerOptions(items)
        })
        .catch(() => {})
        .finally(() => {
          if (active) setIsSearchingCustomers(false)
        })
    }, 200)

    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [isOpen, isEdit, customerSearch])

  useEffect(() => {
    if (!isOpen) return undefined
    if (
      !form.principalAmount ||
      Number(form.principalAmount) <= 0 ||
      form.interestRate === '' ||
      Number(form.interestRate) < 0 ||
      !form.numberOfInstallments ||
      Number(form.numberOfInstallments) < 1 ||
      !form.repaymentFrequencyId ||
      !form.loanStartDate ||
      !form.firstRepaymentDate
    ) {
      return undefined
    }

    let active = true
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setIsPreviewLoading(true)
      previewLoanSchedule(
        {
          principalAmount: form.principalAmount,
          interestType: form.interestType,
          interestTypeId: form.interestTypeId || undefined,
          interestRate: form.interestRate,
          interestRatePeriod: form.interestRatePeriod,
          repaymentFrequencyId: form.repaymentFrequencyId,
          numberOfInstallments: form.numberOfInstallments,
          loanStartDate: form.loanStartDate,
          firstRepaymentDate: form.firstRepaymentDate,
          processingFeeType: form.processingFeeType,
          processingFeeRate: form.processingFeeRate,
        },
        controller.signal,
      )
        .then((res) => {
          if (!active) return
          setPreview(res)
          setPreviewError('')
        })
        .catch((err) => {
          if (active && err.name !== 'CanceledError' && err.name !== 'AbortError') {
            setPreview(null)
            setPreviewError(extractApiError(err, 'Invalid loan terms.'))
          }
        })
        .finally(() => {
          if (active) setIsPreviewLoading(false)
        })
    }, 220)

    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [
    isOpen,
    form.principalAmount,
    form.interestType,
    form.interestTypeId,
    form.interestRate,
    form.interestRatePeriod,
    form.repaymentFrequencyId,
    form.numberOfInstallments,
    form.loanStartDate,
    form.firstRepaymentDate,
    form.processingFeeType,
    form.processingFeeRate,
  ])

  const registerField = (key) => (el) => {
    if (el) {
      fieldRefs.current[key] = el
    } else {
      delete fieldRefs.current[key]
    }
  }

  const clearFieldError = (key) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const scrollToFieldInsideModal = (fieldKey) => {
    requestAnimationFrame(() => {
      const container = dialogRef.current
      const el = fieldRefs.current[fieldKey]
      if (!container) return
      if (el) {
        const cRect = container.getBoundingClientRect()
        const eRect = el.getBoundingClientRect()
        const targetTop = eRect.top - cRect.top + container.scrollTop - 92
        container.scrollTo({
          top: Math.max(0, targetTop),
          behavior: 'smooth',
        })
        if (typeof el.focus === 'function') {
          el.focus({ preventScroll: true })
        }
      } else {
        container.scrollTo({ top: 0, behavior: 'smooth' })
      }
    })
  }

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    clearFieldError(key)
    if (key === 'loanStartDate') clearFieldError('firstRepaymentDate')
    if (key === 'principalAmount') clearFieldError('processingFeeRate')
  }

  const updateGuarantorField = (key, value) => {
    setForm((prev) => ({
      ...prev,
      guarantor: { ...prev.guarantor, [key]: value },
    }))
    clearFieldError(`guarantor.${key}`)
  }

  const handleLoanTypeChange = (nextId) => {
    const matched = loanTypes.find((t) => String(t.id) === String(nextId))
    const nextInterest = interestTypes.find(
      (i) => i.id === matched?.defaultInterestTypeId,
    )
    const nextFreq = frequencies.find(
      (f) => f.id === matched?.defaultRepaymentFrequencyId,
    )
    setForm((prev) => ({
      ...prev,
      loanTypeId: nextId,
      ...(nextInterest
        ? {
            interestTypeId: String(nextInterest.id),
            interestType:
              nextInterest.code === 'REDUCING_BALANCE'
                ? 'Reducing Balance'
                : 'Flat',
          }
        : {}),
      ...(nextFreq ? { repaymentFrequencyId: String(nextFreq.id) } : {}),
    }))
    clearFieldError('loanTypeId')
  }

  const handleAddCollateral = () => {
    setForm((prev) => ({
      ...prev,
      collaterals: [
        ...prev.collaterals,
        {
          securityType: '',
          estimatedValue: '',
          verificationStatus: 'Pending',
          document: null,
        },
      ],
    }))
  }

  const handleUpdateCollateral = (index, key, value) => {
    setForm((prev) => ({
      ...prev,
      collaterals: prev.collaterals.map((item, idx) =>
        idx === index ? { ...item, [key]: value } : item,
      ),
    }))
    clearFieldError(`collateral.${index}.${key}`)
  }

  const handleCollateralFile = async (index, file) => {
    if (!file) {
      handleUpdateCollateral(index, 'document', null)
      return
    }
    try {
      const payload = await readFileAsUploadPayload(file)
      handleUpdateCollateral(index, 'document', payload)
      clearFieldError(`collateral.${index}.document`)
      setFormError('')
    } catch (error) {
      setFieldErrors((prev) => ({
        ...prev,
        [`collateral.${index}.document`]: error.message,
      }))
    }
  }

  const handleRemoveCollateral = (index) => {
    setForm((prev) => ({
      ...prev,
      collaterals: prev.collaterals.filter((_, idx) => idx !== index),
    }))
    setFieldErrors((prev) => {
      const next = {}
      for (const [k, v] of Object.entries(prev)) {
        if (!k.startsWith('collateral.')) {
          next[k] = v
        }
      }
      return next
    })
  }

  const handleSaveLoan = async (submitForApproval) => {
    if (isSubmitting) return
    setFormError('')

    const gMode =
      existingLoan?.loan?.guarantorModeSnapshot || loanConfig.guarantorMode

    const validation = validateLoanForm(form, {
      intent: submitForApproval ? 'submit' : 'draft',
      isEdit,
      selectedCustomer,
      loanTypes,
      guarantorMode: gMode,
      documentTypes: docTypes,
      paymentMethods,
    })

    if (!validation.isValid) {
      setFieldErrors(validation.errors)
      scrollToFieldInsideModal(validation.firstInvalidKey)
      return
    }

    setFieldErrors({})

    const hasGuarantorName = Boolean(form.guarantor.fullName.trim())
    const hasGuarantorMobile = Boolean(form.guarantor.mobileNumber.trim())
    const hasGuarantorRel = Boolean(form.guarantor.relationship.trim())

    const guarantorPayload =
      gMode === 'not_required'
        ? undefined
        : hasGuarantorName || hasGuarantorMobile || hasGuarantorRel
          ? {
              fullName: form.guarantor.fullName,
              mobileNumber: form.guarantor.mobileNumber,
              relationship: form.guarantor.relationship,
              address: form.guarantor.address,
              idDocumentTypeId: form.guarantor.idDocumentTypeId || null,
              idDocumentNumber: form.guarantor.idDocumentNumber || null,
            }
          : null

    const initialCollectorId = existingLoan?.loan?.assignedCollectorId
      ? String(existingLoan.loan.assignedCollectorId)
      : ''
    const isUnchangedInactiveCollector =
      isEdit &&
      Boolean(form.assignedCollectorId) &&
      form.assignedCollectorId === initialCollectorId &&
      !collectors.some(
        (col) => String(col.id) === String(form.assignedCollectorId),
      )

    const payload = {
      ...(isEdit ? {} : { customerId: Number(selectedCustomer.id) }),
      loanTypeId: Number(form.loanTypeId),
      principalAmount: form.principalAmount,
      interestType: form.interestType,
      interestTypeId: form.interestTypeId ? Number(form.interestTypeId) : null,
      interestRate: form.interestRate,
      interestRatePeriod: form.interestRatePeriod,
      repaymentFrequencyId: Number(form.repaymentFrequencyId),
      loanTenure: Number(form.loanTenure),
      numberOfInstallments: Number(form.numberOfInstallments),
      loanStartDate: form.loanStartDate,
      firstRepaymentDate: form.firstRepaymentDate,
      processingFeeType: form.processingFeeType,
      processingFeeRate: form.processingFeeRate || '0',
      lateFeeType: form.lateFeeType,
      lateFeeValue: form.lateFeeValue || '0',
      preferredDisbursementMethodId: form.preferredDisbursementMethodId
        ? Number(form.preferredDisbursementMethodId)
        : null,
      ...(isUnchangedInactiveCollector
        ? {}
        : {
            assignedCollectorId: form.assignedCollectorId
              ? Number(form.assignedCollectorId)
              : null,
          }),
      guarantor: guarantorPayload,
      collaterals: form.collaterals,
      submitForApproval: Boolean(submitForApproval),
    }

    setSubmittingMode(submitForApproval ? 'submit' : 'draft')
    try {
      await onSave(payload)
    } catch (error) {
      setFormError(
        extractApiError(error, 'Unable to save loan application.'),
      )
      dialogRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    } finally {
      setSubmittingMode(null)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className="m-auto w-[min(960px,calc(100vw-2rem))] max-h-[92vh] overflow-y-auto rounded-xl border border-[#E5E7EB] bg-white p-0 text-[#111111] shadow-xl backdrop:bg-black/40"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#E5E7EB] bg-white px-6 py-4">
        <h2 id={titleId} className="text-base font-semibold text-[#111111]">
          {isEdit
            ? `Edit Draft Loan (${existingLoan?.loan?.loanCode})`
            : 'Create New Loan'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#4B5563] hover:border-[#111111] hover:text-[#111111]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          handleSaveLoan(!isEdit)
        }}
        className="flex flex-col gap-5 p-6"
      >
        {formError ? (
          <StatusBanner
            tone="error"
            title="Validation Error"
            message={formError}
          />
        ) : null}

        {loanTypes.length === 0 ? (
          <StatusBanner
            tone="error"
            title="No Loan Types Configured"
            message="Please add at least one active Loan Type in Master Data before creating a loan."
          />
        ) : null}

        {/* 1. Customer Details */}
        <section className="rounded-xl border border-[#E5E7EB] p-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#111111]">
            1. Customer Details
          </h3>

          {!isEdit ? (
            <div className="mt-4 flex flex-col gap-4">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
                  aria-hidden="true"
                />
                <input
                  id="loan-customer-search"
                  type="search"
                  aria-label="Search customer"
                  placeholder="Search..."
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white pl-9 pr-3 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="loan-customer-select"
                  className="mb-1.5 block text-xs font-medium text-[#4B5563]"
                >
                  Select Customer *
                </label>
                <select
                  ref={registerField('customerId')}
                  id="loan-customer-select"
                  value={form.customerId}
                  aria-invalid={Boolean(fieldErrors.customerId)}
                  onChange={(e) => {
                    const id = e.target.value
                    updateField('customerId', id)
                    const found = customerOptions.find(
                      (c) => String(c.id) === String(id),
                    )
                    setSelectedCustomer(found || null)
                  }}
                  className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.customerId))}`}
                >
                  <option value="">
                    {isSearchingCustomers
                      ? 'Searching customers...'
                      : 'Select an active customer'}
                  </option>
                  {customerOptions.map((cust) => (
                    <option key={cust.id} value={cust.id}>
                      {cust.customerCode} — {cust.fullName} ({cust.mobileNumber}) — KYC: {cust.kycStatus}
                    </option>
                  ))}
                </select>
                <FieldError message={fieldErrors.customerId} />
              </div>
            </div>
          ) : null}

          {selectedCustomer ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-[#111111]">
                  {selectedCustomer.fullName}{' '}
                  <span className="font-mono text-xs text-[#6B7280]">
                    ({selectedCustomer.customerCode})
                  </span>
                </p>
                <p className="text-xs text-[#6B7280]">
                  Mobile: {selectedCustomer.mobileNumber}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    selectedCustomer.kycStatus === 'Verified'
                      ? 'bg-[#111111] text-white'
                      : 'border border-[#111111] bg-white text-[#111111]'
                  }`}
                >
                  KYC: {selectedCustomer.kycStatus}
                </span>
                {selectedCustomer.kycStatus !== 'Verified' ? (
                  <Link
                    to={`/dashboard/customers/${selectedCustomer.id}`}
                    className="text-xs font-medium text-[#111111] underline"
                  >
                    Verify KYC
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}

          {selectedCustomer && selectedCustomer.kycStatus !== 'Verified' ? (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#111111] bg-[#FAFAFA] px-3.5 py-2.5 text-xs text-[#111111]">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Loans can only be created for customers with{' '}
                <strong>Verified</strong> KYC status.
              </span>
            </div>
          ) : null}
        </section>

        {/* 2. Loan Details */}
        <section className="rounded-xl border border-[#E5E7EB] p-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#111111]">
            2. Loan Terms &amp; Fee Configuration
          </h3>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="loan-type-select"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Loan Type *
              </label>
              <select
                ref={registerField('loanTypeId')}
                id="loan-type-select"
                value={form.loanTypeId}
                aria-invalid={Boolean(fieldErrors.loanTypeId)}
                onChange={(e) => handleLoanTypeChange(e.target.value)}
                required
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.loanTypeId))}`}
              >
                <option value="">Select Loan Type</option>
                {loanTypes.map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.name}
                  </option>
                ))}
              </select>
              <FieldError message={fieldErrors.loanTypeId} />
            </div>

            <div>
              <label
                htmlFor="loan-principal"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Principal Amount (₹) *
              </label>
              <input
                ref={registerField('principalAmount')}
                id="loan-principal"
                type="number"
                step="0.01"
                min="1"
                required
                aria-invalid={Boolean(fieldErrors.principalAmount)}
                value={form.principalAmount}
                onChange={(e) => updateField('principalAmount', e.target.value)}
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.principalAmount))}`}
              />
              <FieldError message={fieldErrors.principalAmount} />
            </div>

            <div>
              <label
                htmlFor="loan-interest-type"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Interest Type *
              </label>
              <select
                ref={registerField('interestType')}
                id="loan-interest-type"
                value={form.interestType}
                aria-invalid={Boolean(fieldErrors.interestType)}
                onChange={(e) => {
                  const val = e.target.value
                  const matched = interestTypes.find((i) =>
                    val === 'Flat'
                      ? i.code === 'FLAT'
                      : i.code === 'REDUCING_BALANCE',
                  )
                  setForm((prev) => ({
                    ...prev,
                    interestType: val,
                    interestTypeId: matched ? String(matched.id) : '',
                  }))
                  clearFieldError('interestType')
                }}
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.interestType))}`}
              >
                <option value="Flat">Flat</option>
                <option value="Reducing Balance">Reducing Balance</option>
              </select>
              <FieldError message={fieldErrors.interestType} />
            </div>

            <div>
              <label
                htmlFor="loan-interest-rate"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Interest Rate (%) *
              </label>
              <input
                ref={registerField('interestRate')}
                id="loan-interest-rate"
                type="number"
                step="0.0001"
                min="0"
                required
                aria-invalid={Boolean(fieldErrors.interestRate)}
                value={form.interestRate}
                onChange={(e) => updateField('interestRate', e.target.value)}
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.interestRate))}`}
              />
              <FieldError message={fieldErrors.interestRate} />
            </div>

            <div>
              <label
                htmlFor="loan-rate-period"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Interest Rate Period *
              </label>
              <select
                ref={registerField('interestRatePeriod')}
                id="loan-rate-period"
                value={form.interestRatePeriod}
                aria-invalid={Boolean(fieldErrors.interestRatePeriod)}
                onChange={(e) =>
                  updateField('interestRatePeriod', e.target.value)
                }
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.interestRatePeriod))}`}
              >
                <option value="Daily">Daily</option>
                <option value="Monthly">Monthly</option>
                <option value="Yearly">Yearly</option>
              </select>
              <FieldError message={fieldErrors.interestRatePeriod} />
            </div>

            <div>
              <label
                htmlFor="loan-frequency"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Repayment Frequency *
              </label>
              <select
                ref={registerField('repaymentFrequencyId')}
                id="loan-frequency"
                value={form.repaymentFrequencyId}
                aria-invalid={Boolean(fieldErrors.repaymentFrequencyId)}
                onChange={(e) =>
                  updateField('repaymentFrequencyId', e.target.value)
                }
                required
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.repaymentFrequencyId))}`}
              >
                <option value="">Select Repayment Frequency</option>
                {frequencies.map((freq) => (
                  <option key={freq.id} value={freq.id}>
                    {freq.name}
                  </option>
                ))}
              </select>
              <FieldError message={fieldErrors.repaymentFrequencyId} />
            </div>

            <div>
              <label
                htmlFor="loan-tenure"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Loan Tenure *
              </label>
              <input
                ref={registerField('loanTenure')}
                id="loan-tenure"
                type="number"
                min="1"
                step="1"
                required
                aria-invalid={Boolean(fieldErrors.loanTenure)}
                value={form.loanTenure}
                onChange={(e) => {
                  const val = e.target.value
                  setForm((prev) => ({
                    ...prev,
                    loanTenure: val,
                    numberOfInstallments: val,
                  }))
                  clearFieldError('loanTenure')
                  clearFieldError('numberOfInstallments')
                }}
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.loanTenure))}`}
              />
              <FieldError message={fieldErrors.loanTenure} />
            </div>

            <div>
              <label
                htmlFor="loan-installments"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Number of Installments *
              </label>
              <input
                ref={registerField('numberOfInstallments')}
                id="loan-installments"
                type="number"
                min="1"
                step="1"
                required
                aria-invalid={Boolean(fieldErrors.numberOfInstallments)}
                value={form.numberOfInstallments}
                onChange={(e) =>
                  updateField('numberOfInstallments', e.target.value)
                }
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.numberOfInstallments))}`}
              />
              <FieldError message={fieldErrors.numberOfInstallments} />
            </div>

            <div>
              <label
                htmlFor="loan-start-date"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Loan Start Date *
              </label>
              <input
                ref={registerField('loanStartDate')}
                id="loan-start-date"
                type="date"
                required
                aria-invalid={Boolean(fieldErrors.loanStartDate)}
                value={form.loanStartDate}
                onChange={(e) => updateField('loanStartDate', e.target.value)}
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.loanStartDate))}`}
              />
              <FieldError message={fieldErrors.loanStartDate} />
            </div>

            <div>
              <label
                htmlFor="loan-first-repay-date"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                First Repayment Date *
              </label>
              <input
                ref={registerField('firstRepaymentDate')}
                id="loan-first-repay-date"
                type="date"
                required
                aria-invalid={Boolean(fieldErrors.firstRepaymentDate)}
                value={form.firstRepaymentDate}
                onChange={(e) =>
                  updateField('firstRepaymentDate', e.target.value)
                }
                className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.firstRepaymentDate))}`}
              />
              <FieldError message={fieldErrors.firstRepaymentDate} />
            </div>

            <div>
              <label
                htmlFor="loan-proc-fee-rate"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Processing Fee (
                {form.processingFeeType === 'flat' ? '₹ Flat' : '%'})
              </label>
              <div className="flex gap-2">
                <select
                  aria-label="Processing fee type"
                  value={form.processingFeeType}
                  onChange={(e) => {
                    updateField('processingFeeType', e.target.value)
                    clearFieldError('processingFeeRate')
                  }}
                  className="h-10 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                >
                  <option value="percentage">%</option>
                  <option value="flat">₹</option>
                </select>
                <input
                  ref={registerField('processingFeeRate')}
                  id="loan-proc-fee-rate"
                  type="number"
                  step="0.01"
                  min="0"
                  aria-invalid={Boolean(fieldErrors.processingFeeRate)}
                  value={form.processingFeeRate}
                  onChange={(e) =>
                    updateField('processingFeeRate', e.target.value)
                  }
                  className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.processingFeeRate))}`}
                />
              </div>
              <FieldError message={fieldErrors.processingFeeRate} />
            </div>

            <div>
              <label
                htmlFor="loan-late-fee-value"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Late Fee Policy
              </label>
              <div className="flex gap-2">
                <select
                  aria-label="Late fee type"
                  value={form.lateFeeType}
                  onChange={(e) => {
                    updateField('lateFeeType', e.target.value)
                    clearFieldError('lateFeeValue')
                  }}
                  className="h-10 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                >
                  <option value="none">None</option>
                  <option value="flat">₹ Flat</option>
                  <option value="percentage">% Rate</option>
                </select>
                <input
                  ref={registerField('lateFeeValue')}
                  id="loan-late-fee-value"
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={form.lateFeeType === 'none'}
                  aria-invalid={Boolean(fieldErrors.lateFeeValue)}
                  value={form.lateFeeValue}
                  onChange={(e) => updateField('lateFeeValue', e.target.value)}
                  className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none disabled:bg-[#F3F4F6] disabled:text-[#9CA3AF] ${getBorderClass(Boolean(fieldErrors.lateFeeValue))}`}
                />
              </div>
              <FieldError message={fieldErrors.lateFeeValue} />
            </div>

            <div>
              <label
                htmlFor="loan-assigned-collector"
                className="mb-1.5 block text-xs font-medium text-[#111111]"
              >
                Assigned Collector
              </label>
              <select
                id="loan-assigned-collector"
                value={form.assignedCollectorId}
                onChange={(e) =>
                  updateField('assignedCollectorId', e.target.value)
                }
                className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
              >
                <option value="">Unassigned</option>
                {collectors.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.fullName} (@{col.username})
                  </option>
                ))}
                {isEdit &&
                existingLoan?.loan?.assignedCollectorId &&
                !collectors.some(
                  (col) =>
                    String(col.id) ===
                    String(existingLoan.loan.assignedCollectorId),
                ) ? (
                  <option
                    value={String(existingLoan.loan.assignedCollectorId)}
                    disabled
                  >
                    {existingLoan.loan.assignedCollectorName} (Inactive)
                  </option>
                ) : null}
              </select>
            </div>
          </div>

          {/* Schedule Preview */}
          <div className="mt-5 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar
                  className="h-4 w-4 text-[#111111]"
                  aria-hidden="true"
                />
                <span className="text-xs font-semibold uppercase tracking-wider text-[#111111]">
                  Repayment Schedule Preview
                </span>
                {isPreviewLoading ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin text-[#6B7280]"
                    aria-hidden="true"
                  />
                ) : null}
              </div>

              {preview?.installments?.length ? (
                <button
                  type="button"
                  onClick={() => setShowScheduleRows((prev) => !prev)}
                  className="text-xs font-medium text-[#111111] underline"
                >
                  {showScheduleRows
                    ? 'Hide Schedule Table'
                    : `Preview ${preview.installments.length} Installment(s)`}
                </button>
              ) : null}
            </div>

            {previewError ? (
              <p className="mt-2 text-xs text-[#111111]">{previewError}</p>
            ) : preview?.summary ? (
              <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#6B7280]">
                    Total Interest
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums text-[#111111]">
                    {INR_FORMATTER.format(preview.summary.totalInterest)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#6B7280]">
                    Total Payable
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums text-[#111111]">
                    {INR_FORMATTER.format(preview.summary.totalPayable)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#6B7280]">
                    Installment
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums text-[#111111]">
                    {INR_FORMATTER.format(preview.summary.installmentAmount)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#6B7280]">
                    Processing Fee
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums text-[#111111]">
                    {INR_FORMATTER.format(preview.summary.processingFeeAmount)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-[#6B7280]">
                    Maturity Date
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold text-[#111111]">
                    {formatLoanDate(preview.summary.maturityDate)}
                  </dd>
                </div>
              </dl>
            ) : null}

            {showScheduleRows && preview?.installments?.length ? (
              <div className="mt-3 max-h-60 overflow-auto rounded-lg border border-[#E5E7EB] bg-white">
                <table className="w-full table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 border-b border-[#E5E7EB] bg-[#FAFAFA] text-[#6B7280]">
                    <tr>
                      <th className="truncate px-3 py-2">#</th>
                      <th className="truncate px-3 py-2">Due Date</th>
                      <th className="truncate px-3 py-2">Principal Due</th>
                      <th className="truncate px-3 py-2">Interest Due</th>
                      <th className="truncate px-3 py-2">Total Due</th>
                      <th className="truncate px-3 py-2">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] tabular-nums">
                    {preview.installments.map((row) => (
                      <tr key={row.installmentNumber}>
                        <td className="truncate px-3 py-1.5 font-medium">
                          {row.installmentNumber}
                        </td>
                        <td className="truncate px-3 py-1.5 text-[#4B5563]">
                          {formatLoanDate(row.dueDate)}
                        </td>
                        <td className="truncate px-3 py-1.5">
                          {INR_FORMATTER.format(row.principalDue)}
                        </td>
                        <td className="truncate px-3 py-1.5">
                          {INR_FORMATTER.format(row.interestDue)}
                        </td>
                        <td className="truncate px-3 py-1.5 font-medium">
                          {INR_FORMATTER.format(row.totalDue)}
                        </td>
                        <td className="truncate px-3 py-1.5 text-[#4B5563]">
                          {INR_FORMATTER.format(row.closingPrincipal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </section>

        {/* 3. Guarantor Details */}
        <section className="rounded-xl border border-[#E5E7EB] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#111111]">
              3. Guarantor Details
            </h3>
            <span className="rounded-full border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-0.5 text-[11px] font-medium uppercase text-[#4B5563]">
              Policy:{' '}
              {loanConfig.guarantorMode === 'not_required'
                ? 'Not Required'
                : loanConfig.guarantorMode}
            </span>
          </div>

          {loanConfig.guarantorMode === 'not_required' ? (
            <p className="mt-2 text-xs text-[#6B7280]">Not required</p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="guarantor-name"
                  className="mb-1.5 block text-xs font-medium text-[#111111]"
                >
                  Full Name{' '}
                  {loanConfig.guarantorMode === 'mandatory' ? '*' : ''}
                </label>
                <input
                  ref={registerField('guarantor.fullName')}
                  id="guarantor-name"
                  type="text"
                  aria-invalid={Boolean(fieldErrors['guarantor.fullName'])}
                  value={form.guarantor.fullName}
                  onChange={(e) =>
                    updateGuarantorField('fullName', e.target.value)
                  }
                  className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors['guarantor.fullName']))}`}
                />
                <FieldError message={fieldErrors['guarantor.fullName']} />
              </div>

              <div>
                <label
                  htmlFor="guarantor-mobile"
                  className="mb-1.5 block text-xs font-medium text-[#111111]"
                >
                  Mobile Number{' '}
                  {loanConfig.guarantorMode === 'mandatory' ? '*' : ''}
                </label>
                <input
                  ref={registerField('guarantor.mobileNumber')}
                  id="guarantor-mobile"
                  type="tel"
                  aria-invalid={Boolean(fieldErrors['guarantor.mobileNumber'])}
                  value={form.guarantor.mobileNumber}
                  onChange={(e) =>
                    updateGuarantorField('mobileNumber', e.target.value)
                  }
                  className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors['guarantor.mobileNumber']))}`}
                />
                <FieldError message={fieldErrors['guarantor.mobileNumber']} />
              </div>

              <div>
                <label
                  htmlFor="guarantor-relationship"
                  className="mb-1.5 block text-xs font-medium text-[#111111]"
                >
                  Relationship{' '}
                  {loanConfig.guarantorMode === 'mandatory' ? '*' : ''}
                </label>
                <input
                  ref={registerField('guarantor.relationship')}
                  id="guarantor-relationship"
                  type="text"
                  aria-invalid={Boolean(fieldErrors['guarantor.relationship'])}
                  value={form.guarantor.relationship}
                  onChange={(e) =>
                    updateGuarantorField('relationship', e.target.value)
                  }
                  className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors['guarantor.relationship']))}`}
                />
                <FieldError message={fieldErrors['guarantor.relationship']} />
              </div>

              <div>
                <label
                  htmlFor="guarantor-doc-type"
                  className="mb-1.5 block text-xs font-medium text-[#111111]"
                >
                  ID Document Type
                </label>
                <select
                  id="guarantor-doc-type"
                  value={form.guarantor.idDocumentTypeId}
                  onChange={(e) =>
                    updateGuarantorField('idDocumentTypeId', e.target.value)
                  }
                  className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
                >
                  <option value="">None</option>
                  {docTypes.map((dt) => (
                    <option key={dt.id} value={dt.id}>
                      {dt.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="guarantor-doc-number"
                  className="mb-1.5 block text-xs font-medium text-[#111111]"
                >
                  ID Document Number
                </label>
                <input
                  ref={registerField('guarantor.idDocumentNumber')}
                  id="guarantor-doc-number"
                  type="text"
                  aria-invalid={Boolean(
                    fieldErrors['guarantor.idDocumentNumber'],
                  )}
                  value={form.guarantor.idDocumentNumber}
                  onChange={(e) =>
                    updateGuarantorField('idDocumentNumber', e.target.value)
                  }
                  className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors['guarantor.idDocumentNumber']))}`}
                />
                <FieldError
                  message={fieldErrors['guarantor.idDocumentNumber']}
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3">
                <label
                  htmlFor="guarantor-address"
                  className="mb-1.5 block text-xs font-medium text-[#111111]"
                >
                  Guarantor Address
                </label>
                <input
                  id="guarantor-address"
                  type="text"
                  value={form.guarantor.address}
                  onChange={(e) =>
                    updateGuarantorField('address', e.target.value)
                  }
                  className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
                />
              </div>
            </div>
          )}
        </section>

        {/* 4. Collateral / Security */}
        <section className="rounded-xl border border-[#E5E7EB] p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#111111]">
              4. Collateral / Security
            </h3>
            <button
              type="button"
              onClick={handleAddCollateral}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111] hover:border-[#111111]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Security
            </button>
          </div>

          {form.collaterals.length === 0 ? (
            <p className="mt-2 text-xs text-[#6B7280]">No collateral added.</p>
          ) : (
            <div className="mt-4 flex flex-col gap-3">
              {form.collaterals.map((col, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#111111]">
                      Security #{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCollateral(idx)}
                      className="inline-flex items-center gap-1 text-xs text-[#4B5563] hover:text-[#111111]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor={`collateral-type-${idx}`}
                        className="mb-1.5 block text-xs font-medium text-[#111111]"
                      >
                        Security Type
                      </label>
                      <input
                        id={`collateral-type-${idx}`}
                        ref={registerField(`collateral.${idx}.securityType`)}
                        type="text"
                        aria-invalid={Boolean(
                          fieldErrors[`collateral.${idx}.securityType`],
                        )}
                        value={col.securityType}
                        onChange={(e) =>
                          handleUpdateCollateral(
                            idx,
                            'securityType',
                            e.target.value,
                          )
                        }
                        className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors[`collateral.${idx}.securityType`]))}`}
                      />
                      <FieldError
                        message={fieldErrors[`collateral.${idx}.securityType`]}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`collateral-value-${idx}`}
                        className="mb-1.5 block text-xs font-medium text-[#111111]"
                      >
                        Estimated Value (₹)
                      </label>
                      <input
                        id={`collateral-value-${idx}`}
                        ref={registerField(`collateral.${idx}.estimatedValue`)}
                        type="number"
                        min="0"
                        step="0.01"
                        aria-invalid={Boolean(
                          fieldErrors[`collateral.${idx}.estimatedValue`],
                        )}
                        value={col.estimatedValue}
                        onChange={(e) =>
                          handleUpdateCollateral(
                            idx,
                            'estimatedValue',
                            e.target.value,
                          )
                        }
                        className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors[`collateral.${idx}.estimatedValue`]))}`}
                      />
                      <FieldError
                        message={
                          fieldErrors[`collateral.${idx}.estimatedValue`]
                        }
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`collateral-status-${idx}`}
                        className="mb-1.5 block text-xs font-medium text-[#111111]"
                      >
                        Verification Status
                      </label>
                      <select
                        id={`collateral-status-${idx}`}
                        value={col.verificationStatus}
                        onChange={(e) =>
                          handleUpdateCollateral(
                            idx,
                            'verificationStatus',
                            e.target.value,
                          )
                        }
                        className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
                      >
                        <option value="Pending">Pending</option>
                        <option value="Verified">Verified</option>
                      </select>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp"
                      onChange={(e) =>
                        handleCollateralFile(idx, e.target.files?.[0] || null)
                      }
                      className="text-xs text-[#4B5563] file:mr-2 file:rounded file:border file:border-[#E5E7EB] file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[#111111]"
                    />
                    {col.document?.fileName ? (
                      <span className="text-xs text-[#111111]">
                        {col.document.fileName}
                      </span>
                    ) : null}
                  </div>
                  <FieldError
                    message={fieldErrors[`collateral.${idx}.document`]}
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 5. Disbursement Details */}
        <section className="rounded-xl border border-[#E5E7EB] p-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#111111]">
            5. Disbursement Details
          </h3>

          <div className="mt-4 max-w-md">
            <label
              htmlFor="loan-disbursement-method"
              className="mb-1.5 block text-xs font-medium text-[#111111]"
            >
              Disbursement Method *
            </label>
            <select
              ref={registerField('preferredDisbursementMethodId')}
              id="loan-disbursement-method"
              aria-invalid={Boolean(fieldErrors.preferredDisbursementMethodId)}
              value={form.preferredDisbursementMethodId}
              onChange={(e) =>
                updateField('preferredDisbursementMethodId', e.target.value)
              }
              className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${getBorderClass(Boolean(fieldErrors.preferredDisbursementMethodId))}`}
            >
              <option value="">Select Payment Method</option>
              {paymentMethods.map((pm) => (
                <option key={pm.id} value={pm.id}>
                  {pm.name}
                </option>
              ))}
            </select>
            <FieldError message={fieldErrors.preferredDisbursementMethodId} />
          </div>
        </section>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting || loanTypes.length === 0}
            onClick={() => handleSaveLoan(false)}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#111111] bg-white px-4 text-xs font-medium text-[#111111] hover:bg-[#F3F4F6] disabled:opacity-50"
          >
            {submittingMode === 'draft' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {submittingMode === 'draft' ? 'Saving Draft...' : 'Save as Draft'}
          </button>
          <button
            type="submit"
            disabled={isSubmitting || loanTypes.length === 0}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {submittingMode === 'submit' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {submittingMode === 'submit'
              ? 'Submitting...'
              : isEdit
                ? 'Save Changes'
                : 'Submit for Approval'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
