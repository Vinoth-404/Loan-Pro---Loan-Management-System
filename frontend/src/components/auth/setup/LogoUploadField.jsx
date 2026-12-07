import { useRef } from 'react'
import { ImagePlus, Trash2, Upload } from 'lucide-react'
import {
  ACCEPTED_LOGO_MIME_TYPES,
  validateLogoFile,
} from '../../../utils/authValidation'

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export default function LogoUploadField({
  id = 'company-logo',
  file,
  previewUrl,
  error,
  onSelectLogo,
  onRemoveLogo,
  onError,
  disabled = false,
}) {
  const inputRef = useRef(null)
  const errorId = error ? `${id}-error` : undefined
  const hintId = `${id}-hint`

  const handleFileChange = (event) => {
    const selected = event.target.files?.[0]
    // Reset input value so re-selecting the same file after removal triggers onChange
    event.target.value = ''
    if (!selected) return

    const validationError = validateLogoFile(selected)
    if (validationError) {
      onError(validationError)
      return
    }

    onError('')
    onSelectLogo(selected)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-[#111111]">
        Company Logo
      </span>

      <input
        ref={inputRef}
        id={id}
        name="companyLogo"
        type="file"
        accept={ACCEPTED_LOGO_MIME_TYPES.join(',')}
        onChange={handleFileChange}
        disabled={disabled}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ')}
        className="sr-only"
      />

      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-[#FAFAFA] p-3.5 ${
          error ? 'border-[#111111]' : 'border-[#E5E7EB]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Selected company logo preview"
              className="h-12 w-12 shrink-0 rounded-lg border border-[#E5E7EB] bg-white object-contain p-1"
            />
          ) : (
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-dashed border-[#D1D5DB] bg-white text-[#6B7280]"
              aria-hidden="true"
            >
              <ImagePlus className="h-5 w-5" />
            </div>
          )}

          <div className="min-w-0">
            {file ? (
              <>
                <p className="truncate text-sm font-medium text-[#111111]">
                  {file.name}
                </p>
                <p className="text-xs text-[#6B7280]">
                  {formatFileSize(file.size)}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-[#111111]">
                  Upload company logo
                </p>
                <p id={hintId} className="text-xs text-[#6B7280]">
                  PNG, JPG, WEBP, or SVG (max 2 MB)
                </p>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#111111] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {file ? 'Replace' : 'Choose File'}
          </button>

          {file ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                onError('')
                onRemoveLogo()
              }}
              aria-label="Remove selected logo"
              className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:text-[#9CA3AF]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Remove
            </button>
          ) : null}
        </div>
      </div>

      {file && !error ? (
        <p id={hintId} className="text-xs text-[#6B7280]">
          PNG, JPG, WEBP, or SVG (max 2 MB)
        </p>
      ) : null}

      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-[#111111]">
          {error}
        </p>
      ) : null}
    </div>
  )
}
