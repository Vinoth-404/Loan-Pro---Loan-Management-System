import { useState } from 'react'
import { Loader2, Upload } from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  readFileAsDataUrl,
  validateAadhaarFile,
  validateDocumentNumberForType,
  validateKycFile,
} from '../../utils/kycValidation'
import FormField from '../ui/FormField'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

export default function KycUploadModal({
  isOpen,
  documentTypes,
  onClose,
  onUpload,
}) {
  const [documentTypeId, setDocumentTypeId] = useState('')
  const [documentNumber, setDocumentNumber] = useState('')
  const [frontFile, setFrontFile] = useState(null)
  const [backFile, setBackFile] = useState(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [isUploading, setIsUploading] = useState(false)

  if (!isOpen) return null

  const selectedDocType = documentTypes.find(
    (dt) => String(dt.id) === String(documentTypeId),
  )
  const isAadhaarSelected = selectedDocType?.rule?.key === 'aadhaar'
  const showBackSide =
    !isAadhaarSelected && selectedDocType?.rule?.supportsBackSide !== false

  const handleFileChange = (side) => (event) => {
    const file = event.target.files?.[0] || null
    setErrorMessage('')
    if (!file) {
      if (side === 'back') setBackFile(null)
      else setFrontFile(null)
      return
    }

    const fileError =
      isAadhaarSelected && side === 'front'
        ? validateAadhaarFile(file)
        : validateKycFile(file)
    if (fileError) {
      if (side === 'back') setBackFile(null)
      else setFrontFile(null)
      setErrorMessage(fileError)
      return
    }

    if (side === 'back') setBackFile(file)
    else setFrontFile(file)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isUploading) return
    setErrorMessage('')

    if (!documentTypeId || !selectedDocType) {
      setErrorMessage('Please select a Document Type.')
      return
    }

    const docNumErr = validateDocumentNumberForType(
      documentNumber,
      selectedDocType,
    )
    if (docNumErr) {
      setErrorMessage(docNumErr)
      return
    }

    if (!frontFile) {
      setErrorMessage('Please choose the front side document file to upload.')
      return
    }

    setIsUploading(true)
    try {
      const frontDataUrl = await readFileAsDataUrl(frontFile)
      const backDataUrl = backFile ? await readFileAsDataUrl(backFile) : null

      await onUpload({
        documentTypeId: Number(documentTypeId),
        documentNumber: documentNumber.trim(),
        fileName: frontFile.name,
        mimeType: frontFile.type,
        fileDataBase64: frontDataUrl,
        ...(backFile && backDataUrl
          ? {
              backFileName: backFile.name,
              backMimeType: backFile.type,
              backFileDataBase64: backDataUrl,
            }
          : {}),
      })
      onClose()
    } catch (error) {
      setErrorMessage(extractApiError(error, 'Failed to upload KYC document.'))
    } finally {
      setIsUploading(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Upload KYC Document"
      subtitle="Select an active Document Type from Master Data and upload JPG, PNG, WEBP, or PDF files (max 5 MB)."
      size="md"
      disabled={isUploading}
      closeLabel="Close KYC upload modal"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 p-6">
        {errorMessage ? (
          <StatusBanner tone="error" message={errorMessage} />
        ) : null}

        {documentTypes.length === 0 ? (
          <StatusBanner
            tone="info"
            title="No Document Types configured"
            message="Please add at least one active Document Type in Master Data before uploading KYC documents."
          />
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="kyc-doc-type"
            className="text-xs font-medium text-[#111111]"
          >
            Document Type <span aria-hidden="true">*</span>
          </label>
          <select
            id="kyc-doc-type"
            value={documentTypeId}
            onChange={(e) => {
              setDocumentTypeId(e.target.value)
              setBackFile(null)
              setErrorMessage('')
            }}
            disabled={isUploading || documentTypes.length === 0}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB]"
          >
            <option value="">Select document type</option>
            {documentTypes.map((dt) => (
              <option key={dt.id} value={dt.id}>
                {dt.name} ({dt.code})
              </option>
            ))}
          </select>
        </div>

        <FormField
          id="kyc-doc-number"
          name="documentNumber"
          label="Document Number"
          compact
          value={documentNumber}
          onChange={(e) => {
            setDocumentNumber(e.target.value)
            if (errorMessage) setErrorMessage('')
          }}
          required
          disabled={isUploading}
          hint={selectedDocType?.rule?.formatHint || ''}
        />

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="kyc-doc-file"
            className="text-xs font-medium text-[#111111]"
          >
            {isAadhaarSelected
              ? 'Aadhaar Front Side Document (PDF, JPG, JPEG, PNG)'
              : 'Front Side Document'}{' '}
            <span aria-hidden="true">*</span>
          </label>
          <input
            id="kyc-doc-file"
            type="file"
            accept={
              isAadhaarSelected
                ? '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'
                : '.jpg,.jpeg,.png,.webp,.pdf'
            }
            disabled={isUploading || documentTypes.length === 0}
            onChange={handleFileChange('front')}
            className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-3 file:rounded-md file:border-0 file:bg-[#111111] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-[#262626]"
          />
          {frontFile ? (
            <p className="text-xs text-[#6B7280]">
              Front: {frontFile.name} ({(frontFile.size / 1024).toFixed(1)} KB)
            </p>
          ) : null}
        </div>

        {showBackSide ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="kyc-doc-back-file"
              className="text-xs font-medium text-[#111111]"
            >
              Back Side Document
            </label>
            <input
              id="kyc-doc-back-file"
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.pdf"
              disabled={isUploading || documentTypes.length === 0}
              onChange={handleFileChange('back')}
              className="block w-full rounded-lg border border-[#E5E7EB] bg-white p-2 text-xs text-[#4B5563] file:mr-3 file:rounded-md file:border-0 file:bg-[#111111] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-[#262626]"
            />
            {backFile ? (
              <p className="text-xs text-[#6B7280]">
                Back: {backFile.name} ({(backFile.size / 1024).toFixed(1)} KB)
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isUploading}
            className="inline-flex h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={isUploading || documentTypes.length === 0}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
          >
            {isUploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isUploading ? 'Uploading...' : 'Upload Document'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
