import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  Send,
  Upload,
  X,
} from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  fetchKycDocumentBlob,
  getCustomerProfile,
  replaceKycDocument,
  submitKycForVerification,
  uploadKycDocument,
} from '../../services/customerService'
import {
  normalizeKycFileMime,
  readFileAsDataUrl,
  validateAadhaarFile,
  validateDocumentNumberForType,
  validateKycFile,
} from '../../utils/kycValidation'
import { formatLoanDateTime } from '../../utils/loanFormat'
import FormField from '../ui/FormField'
import StatusBanner from '../ui/StatusBanner'

function isAadhaarDocType(docType) {
  return (
    docType?.rule?.key === 'aadhaar' ||
    /AADHAAR|AADHAR|ADHAR|\bUID\b/i.test(
      `${docType?.code || ''} ${docType?.name || ''}`,
    )
  )
}

function getStatusPillClass(status) {
  if (status === 'Verified') return 'bg-[#111111] text-white'
  if (status === 'Rejected' || status === 'Failed') {
    return 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
  }
  if (status === 'Missing') {
    return 'border border-[#D1D5DB] bg-[#FAFAFA] text-[#6B7280]'
  }
  return 'border border-[#111111] bg-white text-[#111111]'
}

export default function EditCustomerKycSection({
  customerId,
  initialKycStatus = 'Not Submitted',
  fallbackDocumentTypes = [],
  disabled = false,
  onKycUpdated,
}) {
  const [profile, setProfile] = useState(null)
  const [isLoading, setIsLoading] = useState(Boolean(customerId))
  const [loadError, setLoadError] = useState('')

  const [editorMode, setEditorMode] = useState(null) // { action: 'upload'|'replace', docType, existingDoc? }
  const [docNumberInput, setDocNumberInput] = useState('')
  const [frontFile, setFrontFile] = useState(null)
  const [backFile, setBackFile] = useState(null)
  const [aadhaarConsent, setAadhaarConsent] = useState(false)
  const [formError, setFormError] = useState('')
  const [isUploading, setIsUploading] = useState(false)
  const [isSubmittingKyc, setIsSubmittingKyc] = useState(false)
  const [feedback, setFeedback] = useState(null)

  const [previewState, setPreviewState] = useState(null) // { url, fileName, mimeType, label }
  const [loadingPreviewKey, setLoadingPreviewKey] = useState('')
  const previewUrlRef = useRef(null)

  const clearPreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
  }, [])

  useEffect(() => clearPreviewUrl, [clearPreviewUrl])

  const loadKycDetails = useCallback(
    async (signal) => {
      if (!customerId) return
      setIsLoading(true)
      setLoadError('')
      try {
        const data = await getCustomerProfile(customerId, signal)
        setProfile(data)
      } catch (error) {
        if (error?.name === 'CanceledError' || error?.name === 'AbortError') {
          return
        }
        setLoadError(
          extractApiError(error, 'Unable to load customer KYC documents.'),
        )
      } finally {
        setIsLoading(false)
      }
    },
    [customerId],
  )

  useEffect(() => {
    if (!customerId) return undefined
    const controller = new AbortController()
    ;(async () => {
      try {
        const data = await getCustomerProfile(customerId, controller.signal)
        setProfile(data)
        setLoadError('')
      } catch (error) {
        if (error?.name === 'CanceledError' || error?.name === 'AbortError') {
          return
        }
        setLoadError(
          extractApiError(error, 'Unable to load customer KYC documents.'),
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    })()
    return () => controller.abort()
  }, [customerId])

  const customerKycStatus = profile?.customer?.kycStatus || initialKycStatus
  const kycDocuments = useMemo(
    () => profile?.kycDocuments || [],
    [profile?.kycDocuments],
  )
  const documentTypes = useMemo(() => {
    const live = profile?.documentTypes || []
    return live.length > 0 ? live : fallbackDocumentTypes
  }, [profile?.documentTypes, fallbackDocumentTypes])

  const actorPerms = profile?.actorPermissions || {}
  const canUploadKyc = Boolean(
    actorPerms.canUploadKyc ?? (actorPerms.canCreate || actorPerms.canEdit),
  )
  const isKycVerified = customerKycStatus === 'Verified'

  const docByTypeId = useMemo(() => {
    const map = new Map()
    for (const doc of kycDocuments) {
      if (!map.has(String(doc.documentTypeId))) {
        map.set(String(doc.documentTypeId), doc)
      }
    }
    return map
  }, [kycDocuments])

  const checklistRows = useMemo(() => {
    const seenDocIds = new Set()
    const rows = documentTypes.map((dt) => {
      const existing = docByTypeId.get(String(dt.id)) || null
      if (existing) seenDocIds.add(existing.id)
      return {
        key: `dt-${dt.id}`,
        docType: dt,
        doc: existing,
        isMandatory: Boolean(dt.isMandatory),
      }
    })
    for (const doc of kycDocuments) {
      if (seenDocIds.has(doc.id)) continue
      rows.push({
        key: `doc-${doc.id}`,
        docType: {
          id: doc.documentTypeId,
          name: doc.documentTypeName,
          code: doc.documentTypeCode,
          isMandatory: Boolean(doc.documentTypeIsMandatory),
          rule: null,
        },
        doc,
        isMandatory: Boolean(doc.documentTypeIsMandatory),
      })
    }
    return rows
  }, [documentTypes, docByTypeId, kycDocuments])

  const mandatoryTypes = documentTypes.filter((dt) => dt.isMandatory)
  const missingMandatoryRows = checklistRows.filter(
    (r) => r.isMandatory && !r.doc,
  )
  const rejectedDocs = kycDocuments.filter(
    (d) => d.verificationStatus === 'Rejected',
  )

  const openUploadForm = (docType, existingDoc = null) => {
    setFeedback(null)
    setFormError('')
    setDocNumberInput('')
    setFrontFile(null)
    setBackFile(null)
    setAadhaarConsent(false)
    setEditorMode({
      action: existingDoc ? 'replace' : 'upload',
      docType,
      existingDoc,
    })
  }

  const closeEditorForm = () => {
    setEditorMode(null)
    setFormError('')
    setFrontFile(null)
    setBackFile(null)
    setDocNumberInput('')
    setAadhaarConsent(false)
  }

  const handleFileChange = (side) => (event) => {
    const file = event.target.files?.[0] || null
    setFormError('')
    if (!file) {
      if (side === 'back') setBackFile(null)
      else setFrontFile(null)
      return
    }
    const isAadhaar = isAadhaarDocType(editorMode?.docType)
    const err =
      isAadhaar && side === 'front'
        ? validateAadhaarFile(file)
        : validateKycFile(file)
    if (err) {
      if (side === 'back') setBackFile(null)
      else setFrontFile(null)
      setFormError(err)
      return
    }
    if (side === 'back') setBackFile(file)
    else setFrontFile(file)
  }

  const handleSaveDocument = async () => {
    if (!editorMode || isUploading || disabled) return
    setFormError('')
    setFeedback(null)

    const { action, docType, existingDoc } = editorMode
    const isReplace = action === 'replace' && existingDoc
    const isAadhaar = isAadhaarDocType(docType)
    const trimmedNumber = docNumberInput.trim()

    if (!isReplace || trimmedNumber) {
      const numErr = validateDocumentNumberForType(trimmedNumber, docType)
      if (numErr) {
        setFormError(numErr)
        return
      }
    }

    if (!frontFile) {
      setFormError(
        isAadhaar
          ? 'Please select an Aadhaar front-side file (PDF, JPG, JPEG, or PNG).'
          : 'Please select a front-side document file.',
      )
      return
    }

    if (isAadhaar && !aadhaarConsent) {
      setFormError(
        'Customer consent is required before uploading Aadhaar documents.',
      )
      return
    }

    setIsUploading(true)
    try {
      const frontDataUrl = await readFileAsDataUrl(frontFile)
      const backDataUrl = backFile ? await readFileAsDataUrl(backFile) : null
      const deferStatus = customerKycStatus === 'Not Submitted'

      const payload = {
        ...(trimmedNumber ? { documentNumber: trimmedNumber } : {}),
        fileName: frontFile.name,
        mimeType: normalizeKycFileMime(frontFile),
        fileDataBase64: frontDataUrl,
        ...(backFile && backDataUrl
          ? {
              backFileName: backFile.name,
              backMimeType: normalizeKycFileMime(backFile),
              backFileDataBase64: backDataUrl,
            }
          : {}),
        ...(isAadhaar
          ? {
              requireAadhaarConsent: true,
              aadhaarConsentAccepted: true,
            }
          : {}),
        submitForVerification: !deferStatus,
      }

      const response = isReplace
        ? await replaceKycDocument(customerId, existingDoc.id, payload)
        : await uploadKycDocument(customerId, {
            documentTypeId: Number(docType.id),
            ...payload,
          })

      setProfile(response)
      onKycUpdated?.(response)
      setFeedback({
        tone: 'info',
        message: response.message || 'KYC document saved.',
      })
      closeEditorForm()
    } catch (error) {
      setFormError(extractApiError(error, 'Failed to save KYC document.'))
    } finally {
      setIsUploading(false)
    }
  }

  const handlePreviewDocument = async (doc, side = 'front') => {
    const previewKey = `${doc.id}-${side}`
    setLoadingPreviewKey(previewKey)
    setFeedback(null)
    try {
      const blob = await fetchKycDocumentBlob(customerId, doc.id, side)
      clearPreviewUrl()
      const objectUrl = URL.createObjectURL(blob)
      previewUrlRef.current = objectUrl
      const isBack = side === 'back'
      setPreviewState({
        url: objectUrl,
        fileName: isBack ? doc.backFileName : doc.fileName,
        mimeType: isBack ? doc.backMimeType : doc.mimeType,
        label: `${doc.documentTypeName} (${isBack ? 'Back' : 'Front'})`,
      })
    } catch (error) {
      setFeedback({
        tone: 'error',
        message: extractApiError(error, 'Unable to preview document.'),
      })
    } finally {
      setLoadingPreviewKey('')
    }
  }

  const handleSubmitForVerification = async () => {
    if (isSubmittingKyc || disabled) return
    setFeedback(null)

    if (mandatoryTypes.length > 0 && missingMandatoryRows.length > 0) {
      setFeedback({
        tone: 'error',
        message: `Upload all mandatory documents before submitting: ${missingMandatoryRows
          .map((r) => r.docType.name)
          .join(', ')}.`,
      })
      return
    }

    if (mandatoryTypes.length === 0 && kycDocuments.length === 0) {
      setFeedback({
        tone: 'error',
        message:
          'Upload at least one KYC document before submitting for verification.',
      })
      return
    }

    if (rejectedDocs.length > 0) {
      setFeedback({
        tone: 'error',
        message: `Replace rejected document(s) before submitting: ${rejectedDocs
          .map((d) => d.documentTypeName)
          .join(', ')}.`,
      })
      return
    }

    setIsSubmittingKyc(true)
    try {
      const response = await submitKycForVerification(customerId)
      setProfile(response)
      onKycUpdated?.(response)
      setFeedback({
        tone: 'info',
        message:
          response.message || 'KYC documents submitted for verification.',
      })
    } catch (error) {
      setFeedback({
        tone: 'error',
        message: extractApiError(
          error,
          'Unable to submit KYC documents for verification.',
        ),
      })
    } finally {
      setIsSubmittingKyc(false)
    }
  }

  const activeEditDocType = editorMode?.docType || null
  const isAadhaarEdit = isAadhaarDocType(activeEditDocType)
  const showBackInput =
    Boolean(activeEditDocType) &&
    !isAadhaarEdit &&
    activeEditDocType?.rule?.supportsBackSide !== false

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
            KYC Documents
          </h3>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getStatusPillClass(
              customerKycStatus,
            )}`}
          >
            {customerKycStatus}
          </span>
        </div>

        {!isLoading && !loadError && canUploadKyc && !isKycVerified ? (
          <button
            type="button"
            disabled={disabled || isUploading || isSubmittingKyc}
            onClick={handleSubmitForVerification}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#111111] px-3 text-xs font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
          >
            {isSubmittingKyc ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isSubmittingKyc ? 'Submitting...' : 'Submit for KYC Verification'}
          </button>
        ) : null}
      </div>

      {feedback ? (
        <StatusBanner tone={feedback.tone} message={feedback.message} />
      ) : null}

      {isLoading ? (
        <div className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-4 text-xs text-[#4B5563]">
          <Loader2 className="h-4 w-4 animate-spin text-[#111111]" aria-hidden="true" />
          Loading customer KYC documents...
        </div>
      ) : loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3 text-xs text-[#111111]">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => loadKycDetails()}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium hover:border-[#111111]"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : (
        <>
          {isKycVerified ? (
            <StatusBanner
              tone="info"
              title="KYC Verified"
              message="Customer KYC has already been verified. Existing documents remain read-only."
            />
          ) : null}

          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4B5563]">
            <span className="rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-1">
              Uploaded:{' '}
              <strong className="text-[#111111]">{kycDocuments.length}</strong>
            </span>
            {mandatoryTypes.length > 0 ? (
              <span className="rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-1">
                Mandatory Missing:{' '}
                <strong className="text-[#111111]">
                  {missingMandatoryRows.length}
                </strong>
              </span>
            ) : null}
            {rejectedDocs.length > 0 ? (
              <span className="rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-1">
                Rejected:{' '}
                <strong className="text-[#111111]">{rejectedDocs.length}</strong>
              </span>
            ) : null}
          </div>

          {checklistRows.length === 0 ? (
            <StatusBanner
              tone="info"
              title="No Document Types Configured"
              message="Add active Document Types in Master Data before uploading customer KYC documents."
            />
          ) : (
            <div className="space-y-2.5">
              {checklistRows.map(({ key, docType, doc, isMandatory }) => {
                const docStatus = doc ? doc.verificationStatus : 'Missing'
                const canReplace =
                  Boolean(doc) &&
                  canUploadKyc &&
                  !isKycVerified &&
                  doc.verificationStatus !== 'Verified'
                const canUploadMissing =
                  !doc && canUploadKyc && !isKycVerified

                return (
                  <div
                    key={key}
                    className="flex flex-col gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <FileText
                          className="h-3.5 w-3.5 shrink-0 text-[#111111]"
                          aria-hidden="true"
                        />
                        <span className="text-xs font-semibold text-[#111111]">
                          {docType.name}
                        </span>
                        {isMandatory ? (
                          <span className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[#4B5563]">
                            Mandatory
                          </span>
                        ) : null}
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${getStatusPillClass(
                            docStatus,
                          )}`}
                        >
                          {docStatus}
                        </span>
                      </div>

                      {doc ? (
                        <div className="space-y-0.5 text-xs text-[#4B5563]">
                          <p className="font-mono text-[#111111]">
                            {doc.documentNumberMasked || '—'} ·{' '}
                            <span className="font-sans text-[#4B5563]">
                              {doc.fileName}
                              {doc.hasBackSide ? ` / ${doc.backFileName}` : ''}
                            </span>
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {doc.verificationStatus === 'Rejected' &&
                            doc.rejectionReason
                              ? `Rejection Reason: ${doc.rejectionReason}`
                              : doc.verificationStatus === 'Verified' &&
                                  doc.verifiedAt
                                ? `Verified ${formatLoanDateTime(doc.verifiedAt)}`
                                : `Uploaded ${formatLoanDateTime(doc.createdAt)}`}
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-[#6B7280]">
                          {isMandatory
                            ? 'Required for KYC submission.'
                            : 'Optional document not uploaded.'}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {doc ? (
                        <>
                          <button
                            type="button"
                            disabled={loadingPreviewKey === `${doc.id}-front`}
                            onClick={() => handlePreviewDocument(doc, 'front')}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#111111] hover:border-[#111111] disabled:opacity-50"
                          >
                            {loadingPreviewKey === `${doc.id}-front` ? (
                              <Loader2
                                className="h-3 w-3 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Eye className="h-3 w-3" aria-hidden="true" />
                            )}
                            Preview
                          </button>

                          {doc.hasBackSide ? (
                            <button
                              type="button"
                              disabled={loadingPreviewKey === `${doc.id}-back`}
                              onClick={() => handlePreviewDocument(doc, 'back')}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#111111] hover:border-[#111111] disabled:opacity-50"
                            >
                              <Eye className="h-3 w-3" aria-hidden="true" />
                              Back
                            </button>
                          ) : null}

                          {canReplace ? (
                            <button
                              type="button"
                              disabled={disabled || isUploading || isSubmittingKyc}
                              onClick={() => openUploadForm(docType, doc)}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#111111] bg-white px-2.5 text-xs font-medium text-[#111111] hover:bg-[#111111] hover:text-white disabled:opacity-50"
                            >
                              <Upload className="h-3 w-3" aria-hidden="true" />
                              Replace Document
                            </button>
                          ) : null}
                        </>
                      ) : canUploadMissing ? (
                        <button
                          type="button"
                          disabled={disabled || isUploading || isSubmittingKyc}
                          onClick={() => openUploadForm(docType, null)}
                          className="inline-flex h-8 items-center gap-1 rounded-md bg-[#111111] px-2.5 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
                        >
                          <Upload className="h-3 w-3" aria-hidden="true" />
                          Upload Document
                        </button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {editorMode ? (
            <div className="space-y-3 rounded-lg border border-[#111111] bg-white p-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2">
                <p className="text-xs font-semibold text-[#111111]">
                  {editorMode.action === 'replace'
                    ? `Replace ${activeEditDocType?.name}`
                    : `Upload ${activeEditDocType?.name}`}
                </p>
                <button
                  type="button"
                  onClick={closeEditorForm}
                  disabled={isUploading}
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#E5E7EB] text-[#4B5563] hover:border-[#111111] hover:text-[#111111]"
                  aria-label="Cancel document upload"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              {formError ? (
                <StatusBanner tone="error" message={formError} />
              ) : null}

              <FormField
                id="edit-kyc-doc-number"
                name="editKycDocNumber"
                label={
                  editorMode.action === 'replace'
                    ? 'Document Number (leave blank to keep existing)'
                    : 'Document Number'
                }
                compact
                required={editorMode.action !== 'replace'}
                value={docNumberInput}
                onChange={(e) => {
                  setDocNumberInput(e.target.value)
                  if (formError) setFormError('')
                }}
                disabled={isUploading}
                hint={activeEditDocType?.rule?.formatHint || ''}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="edit-kyc-front-file"
                    className="text-xs font-medium text-[#111111]"
                  >
                    {isAadhaarEdit
                      ? 'Aadhaar Front Side (PDF, JPG, JPEG, PNG)'
                      : 'Front Side Document'}{' '}
                    <span aria-hidden="true">*</span>
                  </label>
                  <input
                    id="edit-kyc-front-file"
                    type="file"
                    accept={
                      isAadhaarEdit
                        ? '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'
                        : '.jpg,.jpeg,.png,.webp,.pdf'
                    }
                    disabled={isUploading}
                    onChange={handleFileChange('front')}
                    className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-2.5 file:rounded-md file:border-0 file:bg-[#111111] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white hover:file:bg-[#262626]"
                  />
                  {frontFile ? (
                    <span className="text-[11px] text-[#6B7280]">
                      {frontFile.name} ({(frontFile.size / 1024).toFixed(1)} KB)
                    </span>
                  ) : null}
                </div>

                {showBackInput ? (
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="edit-kyc-back-file"
                      className="text-xs font-medium text-[#111111]"
                    >
                      Back Side Document (Optional)
                    </label>
                    <input
                      id="edit-kyc-back-file"
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,.pdf"
                      disabled={isUploading}
                      onChange={handleFileChange('back')}
                      className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-2.5 file:rounded-md file:border-0 file:bg-[#F3F4F6] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[#111111] hover:file:bg-[#E5E7EB]"
                    />
                    {backFile ? (
                      <span className="text-[11px] text-[#6B7280]">
                        {backFile.name} ({(backFile.size / 1024).toFixed(1)} KB)
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {isAadhaarEdit ? (
                <label className="flex items-start gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 text-xs text-[#111111]">
                  <input
                    id="edit-kyc-aadhaar-consent"
                    type="checkbox"
                    checked={aadhaarConsent}
                    disabled={isUploading}
                    onChange={(e) => {
                      setAadhaarConsent(e.target.checked)
                      if (formError) setFormError('')
                    }}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-[#D1D5DB] text-[#111111] accent-[#111111]"
                  />
                  <span>
                    Customer consents to Aadhaar document upload and KYC
                    verification.
                  </span>
                </label>
              ) : null}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={closeEditorForm}
                  className="inline-flex h-8 items-center rounded-md border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111] hover:border-[#111111]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={handleSaveDocument}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#111111] px-3 text-xs font-medium text-white hover:bg-[#262626] disabled:bg-[#9CA3AF]"
                >
                  {isUploading ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {isUploading
                    ? 'Uploading...'
                    : editorMode.action === 'replace'
                      ? 'Save Replacement'
                      : 'Save Document'}
                </button>
              </div>
            </div>
          ) : null}

          {previewState ? (
            <div className="space-y-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-semibold text-[#111111]">
                  {previewState.label} — {previewState.fileName}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    clearPreviewUrl()
                    setPreviewState(null)
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2 text-xs font-medium text-[#4B5563] hover:border-[#111111] hover:text-[#111111]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  Close Preview
                </button>
              </div>
              {previewState.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewState.fileName}
                  src={previewState.url}
                  className="h-64 w-full rounded border border-[#E5E7EB] bg-white"
                />
              ) : (
                <img
                  src={previewState.url}
                  alt={previewState.fileName}
                  className="mx-auto max-h-64 rounded border border-[#E5E7EB] bg-white object-contain"
                />
              )}
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
