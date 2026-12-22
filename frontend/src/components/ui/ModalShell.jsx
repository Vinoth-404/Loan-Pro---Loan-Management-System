import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'

const SIZE_CLASS_MAP = {
  sm: 'w-[calc(100vw-1rem)] sm:w-[calc(100%-2rem)] max-w-md',
  md: 'w-[calc(100vw-1rem)] sm:w-[calc(100%-2rem)] max-w-lg',
  lg: 'w-[calc(100vw-1rem)] sm:w-[calc(100%-2rem)] max-w-3xl',
  xl: 'w-[calc(100vw-1rem)] sm:w-[calc(100%-2rem)] max-w-5xl',
}

/**
 * Shared accessible <dialog> shell with consistent header, padding, borders,
 * focus/escape guards, and responsive viewport bounds across all modules.
 */
export default function ModalShell({
  isOpen,
  title,
  subtitle = '',
  size = 'md',
  disabled = false,
  onClose,
  headerActions = null,
  headerClassName = '',
  closeLabel = 'Close modal',
  dialogRef: externalRef = null,
  children,
}) {
  const internalRef = useRef(null)
  const resolvedRef = externalRef || internalRef
  const titleId = useId()

  useEffect(() => {
    const dialog = resolvedRef.current
    if (!dialog) return
    if (isOpen) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [isOpen, resolvedRef])

  if (!isOpen) return null

  const widthClass = SIZE_CLASS_MAP[size] || SIZE_CLASS_MAP.md

  return (
    <dialog
      ref={resolvedRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (!disabled) onClose?.()
      }}
      onCancel={(e) => {
        if (disabled) {
          e.preventDefault()
          return
        }
        e.preventDefault()
        onClose?.()
      }}
      className={`m-auto max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto overscroll-contain rounded-xl border border-[#E5E7EB] bg-white p-0 text-[#111111] shadow-xl backdrop:bg-black/40 ${widthClass}`}
    >
      <div className={`sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-4 py-3 sm:gap-4 sm:px-6 sm:py-4 ${headerClassName}`}>
        <div className="min-w-0">
          <h2
            id={titleId}
            className="truncate text-sm font-semibold text-[#111111] sm:text-base"
          >
            {title}
          </h2>
          {subtitle ? (
            <p className="mt-0.5 truncate text-xs text-[#6B7280]">{subtitle}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {headerActions}
          <button
            type="button"
            onClick={() => {
              if (!disabled) onClose?.()
            }}
            disabled={disabled}
            aria-label={closeLabel}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111] disabled:cursor-not-allowed disabled:opacity-50 sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {children}
    </dialog>
  )
}
