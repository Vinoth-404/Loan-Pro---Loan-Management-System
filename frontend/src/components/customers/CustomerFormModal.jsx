import { useEffect, useRef, useState } from 'react'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { extractApiError } from '../../services/api'
import {
  validateFullName,
  validateIndianMobile,
} from '../../utils/authValidation'
import {
  normalizeKycFileMime,
  readFileAsDataUrl,
  validateAadhaarFile,
  validateCustomerPhotoFile,
  validateDocumentNumberForType,
  validateKycFile,
} from '../../utils/kycValidation'
import FormField from '../ui/FormField'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import CustomerCredentialsSection from './CustomerCredentialsSection'
import EditCustomerKycSection from './EditCustomerKycSection'

const GENDER_OPTIONS = ['Male', 'Female', 'Other', 'Prefer not to say']

function createEmptyKycDraft(defaultDocTypeId = '') {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    documentTypeId: defaultDocTypeId ? String(defaultDocTypeId) : '',
    documentNumber: '',
    frontFile: null,
    backFile: null,
  }
}

function getInitialFormState(customer) {
  if (customer) {
    return {
      fullName: customer.fullName || '',
      mobileNumber: customer.mobileNumber || '',
      email: customer.email || '',
      dateOfBirth: customer.dateOfBirth || '',
      gender: customer.gender || '',
      doorNumber: customer.doorNumber || '',
      street: customer.street || '',
      areaVillage: customer.areaVillage || '',
      city: customer.city || '',
      district: customer.district || '',
      state: customer.state || '',
      pinCode: customer.pinCode || '',
      assignedCollectorId: customer.assignedCollectorId
        ? String(customer.assignedCollectorId)
        : '',
    }
  }

  return {
    fullName: '',
    mobileNumber: '',
    email: '',
    dateOfBirth: '',
    gender: '',
    doorNumber: '',
    street: '',
    areaVillage: '',
    city: '',
    district: '',
    state: '',
    pinCode: '',
    assignedCollectorId: '',
  }
}

export default function CustomerFormModal({
  isOpen,
  mode,
  initialCustomer,
  documentTypes = [],
  collectors = [],
  canAssignCollector = true,
  actorPermissions = null,
  onClose,
  onSave,
  onKycUpdated,
  onCredentialsUpdated,
}) {
  const { user } = useAuth()
  const isAdmin = user?.role === 'Admin'
  const isManager = user?.role === 'Manager'
  const isAdminOrManager = isAdmin || isManager
  const canViewCredentials = Boolean(
    actorPermissions?.canViewCredentials ?? isAdminOrManager,
  )
  const canGenerateCredentials = Boolean(
    actorPermissions?.canGenerateCredentials ?? isAdmin,
  )
  const canResetCredentials = Boolean(
    actorPermissions?.canResetCredentials ?? isAdmin,
  )
  const nameInputRef = useRef(null)

  const [customerSnapshot, setCustomerSnapshot] = useState(initialCustomer)
  const [form, setForm] = useState(() => getInitialFormState(initialCustomer))
  const [kycDrafts, setKycDrafts] = useState(() => [
    createEmptyKycDraft(documentTypes[0]?.id || ''),
  ])
  const [errors, setErrors] = useState({})
  const [kycErrors, setKycErrors] = useState({})
  const [customerPhoto, setCustomerPhoto] = useState(null)
  const [aadhaarConsent, setAadhaarConsent] = useState(false)
  const [apiError, setApiError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    requestAnimationFrame(() => {
      nameInputRef.current?.focus()
    })
  }, [isOpen])

  if (!isOpen) return null

  const isEdit = mode === 'edit'

  const setField = (key) => (event) => {
    const value = event.target.value
    setForm((prev) => ({ ...prev, [key]: value }))
    if (errors[key]) {
      setErrors((prev) => ({ ...prev, [key]: '' }))
    }
    if (apiError) setApiError('')
  }

  const updateKycRow = (rowKey, patch) => {
    setKycDrafts((prev) =>
      prev.map((row) => (row.key === rowKey ? { ...row, ...patch } : row)),
    )
    if (apiError) setApiError('')
  }

  const clearKycRowError = (rowKey, fieldName) => {
    setKycErrors((prev) => {
      if (!prev[rowKey]?.[fieldName]) return prev
      return {
        ...prev,
        [rowKey]: { ...prev[rowKey], [fieldName]: '' },
      }
    })
  }

  const handleKycFileSelect = (rowKey, side) => (event) => {
    const file = event.target.files?.[0] || null
    const errKey = side === 'back' ? 'backFile' : 'frontFile'
    const stateKey = side === 'back' ? 'backFile' : 'frontFile'
    const row = kycDrafts.find((r) => r.key === rowKey)
    const docType = documentTypes.find(
      (dt) => String(dt.id) === String(row?.documentTypeId),
    )
    const isAadhaar = docType?.rule?.key === 'aadhaar'

    if (!file) {
      updateKycRow(rowKey, { [stateKey]: null })
      clearKycRowError(rowKey, errKey)
      return
    }

    const fileError =
      isAadhaar && side === 'front'
        ? validateAadhaarFile(file)
        : validateKycFile(file)
    if (fileError) {
      updateKycRow(rowKey, { [stateKey]: null })
      setKycErrors((prev) => ({
        ...prev,
        [rowKey]: { ...(prev[rowKey] || {}), [errKey]: fileError },
      }))
      return
    }

    updateKycRow(rowKey, { [stateKey]: file })
    clearKycRowError(rowKey, errKey)
  }

  const handleCustomerPhotoSelect = (event) => {
    const file = event.target.files?.[0] || null
    setApiError('')
    if (!file) {
      setCustomerPhoto(null)
      setErrors((prev) => ({ ...prev, customerPhoto: '' }))
      return
    }
    const err = validateCustomerPhotoFile(file)
    if (err) {
      setCustomerPhoto(null)
      setErrors((prev) => ({ ...prev, customerPhoto: err }))
      return
    }
    setCustomerPhoto(file)
    setErrors((prev) => ({ ...prev, customerPhoto: '' }))
  }

  const handleAddKycRow = () => {
    const selectedIds = new Set(kycDrafts.map((r) => String(r.documentTypeId)))
    const nextAvailable = documentTypes.find(
      (dt) => !selectedIds.has(String(dt.id)),
    )
    setKycDrafts((prev) => [
      ...prev,
      createEmptyKycDraft(nextAvailable?.id || ''),
    ])
  }

  const handleRemoveKycRow = (rowKey) => {
    if (kycDrafts.length <= 1) return
    setKycDrafts((prev) => prev.filter((row) => row.key !== rowKey))
    setKycErrors((prev) => {
      const next = { ...prev }
      delete next[rowKey]
      return next
    })
  }

  const validateForm = () => {
    const nextErrors = {}

    const nameErr = validateFullName(form.fullName)
    if (nameErr) nextErrors.fullName = nameErr

    const mobileErr = validateIndianMobile(form.mobileNumber)
    if (mobileErr) nextErrors.mobileNumber = mobileErr

    if (
      form.email.trim() &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())
    ) {
      nextErrors.email = 'Enter a valid email address.'
    }

    if (form.pinCode.trim() && !/^[1-9]\d{5}$/.test(form.pinCode.trim())) {
      nextErrors.pinCode = 'PIN code must be a valid 6-digit Indian PIN code.'
    }

    const nextKycErrors = {}
    let kycValid = true

    if (!isEdit) {
      if (documentTypes.length === 0) {
        nextErrors.kycSection =
          'No active Document Types exist in Master Data. Add at least one Document Type first.'
        kycValid = false
      } else if (kycDrafts.length === 0) {
        nextErrors.kycSection =
          'At least one KYC identity document is required.'
        kycValid = false
      } else {
        const seenTypes = new Set()
        const docTypeMap = new Map(
          documentTypes.map((dt) => [String(dt.id), dt]),
        )

        for (const row of kycDrafts) {
          const rowErr = {}
          const docType = docTypeMap.get(String(row.documentTypeId))
          const isAadhaar = docType?.rule?.key === 'aadhaar'

          if (!row.documentTypeId || !docType) {
            rowErr.documentTypeId = 'Select a Document Type.'
          } else if (seenTypes.has(String(docType.id))) {
            rowErr.documentTypeId =
              'Each document row must use a different Document Type.'
          } else {
            seenTypes.add(String(docType.id))
          }

          const numberErr = validateDocumentNumberForType(
            row.documentNumber,
            docType,
          )
          if (numberErr) rowErr.documentNumber = numberErr

          if (!row.frontFile) {
            rowErr.frontFile = isAadhaar
              ? 'Aadhaar front-side document upload is required.'
              : 'Front side document upload is required.'
          } else {
            const frontErr = isAadhaar
              ? validateAadhaarFile(row.frontFile)
              : validateKycFile(row.frontFile)
            if (frontErr) rowErr.frontFile = frontErr
          }

          if (!isAadhaar && row.backFile) {
            const backErr = validateKycFile(row.backFile)
            if (backErr) rowErr.backFile = backErr
          }

          if (Object.keys(rowErr).length > 0) {
            nextKycErrors[row.key] = rowErr
            kycValid = false
          }
        }

        const hasAadhaarSelected = kycDrafts.some(
          (r) => docTypeMap.get(String(r.documentTypeId))?.rule?.key === 'aadhaar',
        )
        if (hasAadhaarSelected) {
          const photoErr = validateCustomerPhotoFile(customerPhoto)
          if (photoErr) nextErrors.customerPhoto = photoErr
          if (!aadhaarConsent) {
            nextErrors.aadhaarConsent =
              'Customer consent is required for Aadhaar document submission.'
          }
        }
      }
    }

    setErrors(nextErrors)
    setKycErrors(nextKycErrors)
    return Object.keys(nextErrors).length === 0 && kycValid
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isSaving) return
    setApiError('')

    if (!validateForm()) return

    setIsSaving(true)
    try {
      const payload = {
        fullName: form.fullName.trim(),
        mobileNumber: form.mobileNumber.trim(),
        email: form.email.trim(),
        dateOfBirth: form.dateOfBirth.trim(),
        gender: form.gender,
        doorNumber: form.doorNumber.trim(),
        street: form.street.trim(),
        areaVillage: form.areaVillage.trim(),
        city: form.city.trim(),
        district: form.district.trim(),
        state: form.state.trim(),
        pinCode: form.pinCode.trim(),
      }

      if (canAssignCollector) {
        payload.assignedCollectorId = form.assignedCollectorId
          ? Number(form.assignedCollectorId)
          : null
      }

      if (!isEdit) {
        const docTypeMap = new Map(
          documentTypes.map((dt) => [String(dt.id), dt]),
        )
        const hasAadhaarSelected = kycDrafts.some(
          (r) => docTypeMap.get(String(r.documentTypeId))?.rule?.key === 'aadhaar',
        )

        payload.kycDocuments = await Promise.all(
          kycDrafts.map(async (row) => {
            const docType = docTypeMap.get(String(row.documentTypeId))
            const isAadhaar = docType?.rule?.key === 'aadhaar'
            const frontDataUrl = await readFileAsDataUrl(row.frontFile)
            const backDataUrl =
              !isAadhaar && row.backFile
                ? await readFileAsDataUrl(row.backFile)
                : null

            return {
              documentTypeId: Number(row.documentTypeId),
              documentNumber: row.documentNumber.trim(),
              fileName: row.frontFile.name,
              mimeType: normalizeKycFileMime(row.frontFile),
              fileDataBase64: frontDataUrl,
              ...(!isAadhaar && row.backFile && backDataUrl
                ? {
                    backFileName: row.backFile.name,
                    backMimeType: normalizeKycFileMime(row.backFile),
                    backFileDataBase64: backDataUrl,
                  }
                : {}),
            }
          }),
        )

        if (hasAadhaarSelected) {
          payload.aadhaarConsentAccepted = Boolean(aadhaarConsent)
          if (customerPhoto) {
            const customerPhotoDataUrl = await readFileAsDataUrl(customerPhoto)
            payload.customerPhoto = {
              fileName: customerPhoto.name,
              mimeType: normalizeKycFileMime(customerPhoto),
              dataUrl: customerPhotoDataUrl,
            }
          }
        }
      }

      await onSave(payload)
      onClose()
    } catch (error) {
      setApiError(
        extractApiError(
          error,
          `Failed to ${isEdit ? 'update' : 'create'} customer.`,
        ),
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title={
        isEdit
          ? `Edit Customer — ${initialCustomer?.customerCode || ''}`
          : 'Add Customer'
      }
      size="lg"
      disabled={isSaving}
      closeLabel="Close customer form"
      onClose={onClose}
    >
      <form
        onSubmit={handleSubmit}
        noValidate
        className="flex flex-col gap-5 p-6"
      >
        {apiError ? <StatusBanner tone="error" message={apiError} /> : null}

        {/* Section 1: Personal Information */}
        <section className="space-y-4">
          <h3 className="border-b border-[#E5E7EB] pb-2 text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Personal Information
          </h3>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              id="cust-full-name"
              name="fullName"
              label="Full Name"
              compact
              value={form.fullName}
              onChange={setField('fullName')}
              error={errors.fullName}
              required
              disabled={isSaving}
              inputRef={nameInputRef}
            />

            <FormField
              id="cust-mobile"
              name="mobileNumber"
              label="Mobile Number"
              type="tel"
              inputMode="tel"
              compact
              value={form.mobileNumber}
              onChange={setField('mobileNumber')}
              error={errors.mobileNumber}
              required
              disabled={isSaving}
            />

            <FormField
              id="cust-email"
              name="email"
              label="Email"
              type="email"
              compact
              value={form.email}
              onChange={setField('email')}
              error={errors.email}
              disabled={isSaving}
            />

            <FormField
              id="cust-dob"
              name="dateOfBirth"
              label="Date of Birth"
              type="date"
              compact
              value={form.dateOfBirth}
              onChange={setField('dateOfBirth')}
              disabled={isSaving}
            />

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="cust-gender"
                className="text-xs font-medium text-[#111111]"
              >
                Gender
              </label>
              <select
                id="cust-gender"
                name="gender"
                value={form.gender}
                onChange={setField('gender')}
                disabled={isSaving}
                className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB]"
              >
                <option value="">Select gender</option>
                {GENDER_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            {canAssignCollector ? (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="cust-collector"
                  className="text-xs font-medium text-[#111111]"
                >
                  Assigned Collector
                </label>
                <select
                  id="cust-collector"
                  name="assignedCollectorId"
                  value={form.assignedCollectorId}
                  onChange={setField('assignedCollectorId')}
                  disabled={isSaving}
                  className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB]"
                >
                  <option value="">Unassigned</option>
                  {isEdit &&
                  initialCustomer?.assignedCollectorId &&
                  !collectors.some(
                    (c) =>
                      String(c.id) === String(initialCustomer.assignedCollectorId),
                  ) ? (
                    <option
                      value={String(initialCustomer.assignedCollectorId)}
                      disabled
                    >
                      {initialCustomer.assignedCollectorName} (Inactive)
                    </option>
                  ) : null}
                  {collectors.map((col) => (
                    <option key={col.id} value={String(col.id)}>
                      {col.fullName}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
        </section>

        {/* Section 2: Address Information */}
        <section className="space-y-4">
          <h3 className="border-b border-[#E5E7EB] pb-2 text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            Address Information
          </h3>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              id="cust-door-number"
              name="doorNumber"
              label="Door Number"
              compact
              value={form.doorNumber}
              onChange={setField('doorNumber')}
              disabled={isSaving}
            />

            <FormField
              id="cust-street"
              name="street"
              label="Street"
              compact
              value={form.street}
              onChange={setField('street')}
              disabled={isSaving}
            />

            <FormField
              id="cust-area"
              name="areaVillage"
              label="Area / Village"
              compact
              value={form.areaVillage}
              onChange={setField('areaVillage')}
              disabled={isSaving}
            />

            <FormField
              id="cust-city"
              name="city"
              label="City"
              compact
              value={form.city}
              onChange={setField('city')}
              disabled={isSaving}
            />

            <FormField
              id="cust-district"
              name="district"
              label="District"
              compact
              value={form.district}
              onChange={setField('district')}
              disabled={isSaving}
            />

            <FormField
              id="cust-state"
              name="state"
              label="State"
              compact
              value={form.state}
              onChange={setField('state')}
              disabled={isSaving}
            />

            <FormField
              id="cust-pin"
              name="pinCode"
              label="PIN Code"
              inputMode="numeric"
              compact
              value={form.pinCode}
              onChange={setField('pinCode')}
              error={errors.pinCode}
              disabled={isSaving}
            />
          </div>
        </section>

        {/* Section 3: Mandatory KYC Documents (Add Customer) */}
        {!isEdit ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                KYC Documents <span aria-hidden="true">*</span>
              </h3>

              {documentTypes.length > kycDrafts.length ? (
                <button
                  type="button"
                  onClick={handleAddKycRow}
                  disabled={isSaving}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Document
                </button>
              ) : null}
            </div>

            {errors.kycSection ? (
              <StatusBanner tone="error" message={errors.kycSection} />
            ) : null}

            {documentTypes.length === 0 ? (
              <StatusBanner
                tone="info"
                title="No Document Types configured"
                message="Please add at least one active Document Type in Master Data before creating customers."
              />
            ) : (
              <div className="space-y-4">
                {kycDrafts.map((row, idx) => {
                  const selectedDocType = documentTypes.find(
                    (dt) => String(dt.id) === String(row.documentTypeId),
                  )
                  const rowErr = kycErrors[row.key] || {}
                  const isAadhaarRow = selectedDocType?.rule?.key === 'aadhaar'
                  const showBackUpload =
                    !isAadhaarRow &&
                    selectedDocType?.rule?.supportsBackSide !== false

                  return (
                    <div
                      key={row.key}
                      className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#111111]">
                          Identity Document #{idx + 1}
                        </p>
                        {kycDrafts.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => handleRemoveKycRow(row.key)}
                            disabled={isSaving}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 text-[11px] font-medium text-[#111111] hover:border-[#111111]"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            Remove
                          </button>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="flex flex-col gap-1.5">
                          <label
                            htmlFor={`cust-kyc-type-${idx}`}
                            className="text-xs font-medium text-[#111111]"
                          >
                            Document Type <span aria-hidden="true">*</span>
                          </label>
                          <select
                            id={`cust-kyc-type-${idx}`}
                            value={row.documentTypeId}
                            disabled={isSaving}
                            onChange={(e) => {
                              const nextType = documentTypes.find(
                                (dt) => String(dt.id) === String(e.target.value),
                              )
                              const nextIsAadhaar =
                                nextType?.rule?.key === 'aadhaar'
                              updateKycRow(row.key, {
                                documentTypeId: e.target.value,
                                ...(nextIsAadhaar ? { backFile: null } : {}),
                              })
                              clearKycRowError(row.key, 'documentTypeId')
                              if (nextIsAadhaar) {
                                clearKycRowError(row.key, 'backFile')
                              }
                            }}
                            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
                          >
                            <option value="">Select document type</option>
                            {documentTypes.map((dt) => (
                              <option key={dt.id} value={dt.id}>
                                {dt.name}
                                {dt.isMandatory ? ' (Mandatory)' : ''}
                              </option>
                            ))}
                          </select>
                          {rowErr.documentTypeId ? (
                            <p role="alert" className="text-xs text-[#111111]">
                              {rowErr.documentTypeId}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <label
                            htmlFor={`cust-kyc-num-${idx}`}
                            className="text-xs font-medium text-[#111111]"
                          >
                            Document Number <span aria-hidden="true">*</span>
                          </label>
                          <input
                            id={`cust-kyc-num-${idx}`}
                            type="text"
                            value={row.documentNumber}
                            disabled={isSaving}
                            onChange={(e) => {
                              updateKycRow(row.key, {
                                documentNumber: e.target.value,
                              })
                              clearKycRowError(row.key, 'documentNumber')
                            }}
                            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
                          />
                          {rowErr.documentNumber ? (
                            <p role="alert" className="text-xs text-[#111111]">
                              {rowErr.documentNumber}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div
                        className={`grid grid-cols-1 gap-3 ${showBackUpload ? 'sm:grid-cols-2' : ''}`}
                      >
                        <div className="flex flex-col gap-1.5">
                          <label
                            htmlFor={`cust-kyc-front-${idx}`}
                            className="text-xs font-medium text-[#111111]"
                          >
                            {isAadhaarRow
                              ? 'Aadhaar Card Front Side Upload (PDF, JPG, JPEG, PNG)'
                              : 'Front Side Upload'}{' '}
                            <span aria-hidden="true">*</span>
                          </label>
                          <input
                            id={`cust-kyc-front-${idx}`}
                            type="file"
                            accept={
                              isAadhaarRow
                                ? '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'
                                : '.jpg,.jpeg,.png,.webp,.pdf'
                            }
                            disabled={isSaving}
                            onChange={handleKycFileSelect(row.key, 'front')}
                            className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-2 file:rounded file:border-0 file:bg-[#111111] file:px-2.5 file:py-1 file:text-[11px] file:font-medium file:text-white"
                          />
                          {row.frontFile ? (
                            <p className="text-[11px] text-[#6B7280]">
                              {row.frontFile.name} (
                              {(row.frontFile.size / 1024).toFixed(1)} KB)
                            </p>
                          ) : null}
                          {rowErr.frontFile ? (
                            <p role="alert" className="text-xs text-[#111111]">
                              {rowErr.frontFile}
                            </p>
                          ) : null}
                        </div>

                        {showBackUpload ? (
                          <div className="flex flex-col gap-1.5">
                            <label
                              htmlFor={`cust-kyc-back-${idx}`}
                              className="text-xs font-medium text-[#111111]"
                            >
                              Back Side Upload
                            </label>
                            <input
                              id={`cust-kyc-back-${idx}`}
                              type="file"
                              accept=".jpg,.jpeg,.png,.webp,.pdf"
                              disabled={isSaving}
                              onChange={handleKycFileSelect(row.key, 'back')}
                              className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-2 file:rounded file:border-0 file:bg-[#111111] file:px-2.5 file:py-1 file:text-[11px] file:font-medium file:text-white"
                            />
                            {row.backFile ? (
                              <p className="text-[11px] text-[#6B7280]">
                                {row.backFile.name} (
                                {(row.backFile.size / 1024).toFixed(1)} KB)
                              </p>
                            ) : null}
                            {rowErr.backFile ? (
                              <p role="alert" className="text-xs text-[#111111]">
                                {rowErr.backFile}
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )
                })}

                {kycDrafts.some(
                  (r) =>
                    documentTypes.find(
                      (dt) => String(dt.id) === String(r.documentTypeId),
                    )?.rule?.key === 'aadhaar',
                ) ? (
                  <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4">
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="cust-aadhaar-photo"
                        className="text-xs font-medium text-[#111111]"
                      >
                        Customer Photo (JPG, JPEG, PNG){' '}
                        <span aria-hidden="true">*</span>
                      </label>
                      <input
                        id="cust-aadhaar-photo"
                        type="file"
                        accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                        disabled={isSaving}
                        onChange={handleCustomerPhotoSelect}
                        className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-2 file:rounded file:border-0 file:bg-[#111111] file:px-2.5 file:py-1 file:text-[11px] file:font-medium file:text-white"
                      />
                      {customerPhoto ? (
                        <p className="text-[11px] text-[#6B7280]">
                          {customerPhoto.name} (
                          {(customerPhoto.size / 1024).toFixed(1)} KB)
                        </p>
                      ) : null}
                      {errors.customerPhoto ? (
                        <p role="alert" className="text-xs text-[#111111]">
                          {errors.customerPhoto}
                        </p>
                      ) : null}
                    </div>

                    <div>
                      <label className="flex items-start gap-2.5 text-xs text-[#4B5563]">
                        <input
                          id="cust-aadhaar-consent"
                          type="checkbox"
                          checked={aadhaarConsent}
                          disabled={isSaving}
                          onChange={(e) => {
                            setAadhaarConsent(e.target.checked)
                            if (errors.aadhaarConsent) {
                              setErrors((prev) => ({
                                ...prev,
                                aadhaarConsent: '',
                              }))
                            }
                          }}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#D1D5DB] accent-[#111111]"
                        />
                        <span>
                          Customer consents to Aadhaar document and photo
                          verification.
                        </span>
                      </label>
                      {errors.aadhaarConsent ? (
                        <p
                          role="alert"
                          className="mt-1 text-xs text-[#111111]"
                        >
                          {errors.aadhaarConsent}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        ) : (
          <div className="flex flex-col gap-5">
            <EditCustomerKycSection
              customerId={initialCustomer?.id}
              initialKycStatus={initialCustomer?.kycStatus}
              fallbackDocumentTypes={documentTypes}
              disabled={isSaving}
              onKycUpdated={onKycUpdated}
            />
            {isAdminOrManager &&
            customerSnapshot &&
            (canViewCredentials ||
              canGenerateCredentials ||
              canResetCredentials) ? (
              <CustomerCredentialsSection
                customer={customerSnapshot}
                canViewCredentials={canViewCredentials}
                canGenerateCredentials={canGenerateCredentials}
                canResetCredentials={canResetCredentials}
                disabled={isSaving}
                onCredentialsUpdated={(updatedCustomer) => {
                  setCustomerSnapshot(updatedCustomer)
                  onCredentialsUpdated?.(updatedCustomer)
                }}
              />
            ) : null}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="inline-flex h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={isSaving || (!isEdit && documentTypes.length === 0)}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {isSaving
              ? 'Saving...'
              : isEdit
                ? 'Save Changes'
                : 'Create Customer'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
