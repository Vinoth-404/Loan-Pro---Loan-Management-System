import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'

export default function PasswordField({
  id,
  name,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  required = false,
  autoComplete = 'current-password',
  enterKeyHint,
  disabled = false,
  compact = false,
  inputRef,
}) {
  const [visible, setVisible] = useState(false)

  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className={
          compact
            ? 'text-xs font-medium text-[#111111]'
            : 'text-sm font-medium text-[#111111]'
        }
      >
        {label}
        {required ? (
          <span className="ml-1 text-[#6B7280]" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>

      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          name={name || id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          required={required}
          disabled={disabled}
          autoComplete={autoComplete}
          enterKeyHint={enterKeyHint}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          className={`w-full rounded-lg border bg-white text-[#111111] placeholder:text-[#9CA3AF] transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#F9FAFB] disabled:text-[#9CA3AF] ${
            compact
              ? 'h-11 sm:h-10 pl-3 pr-11 sm:pr-10 text-base sm:text-sm'
              : 'h-11 py-2 pl-3.5 pr-11 text-base sm:text-sm'
          } ${
            error
              ? 'border-[#111111]'
              : 'border-[#E5E7EB] hover:border-[#9CA3AF] focus:border-[#111111]'
          }`}
        />

        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          disabled={disabled}
          aria-pressed={visible}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-[#6B7280] transition-colors hover:text-[#111111] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {visible ? (
            <EyeOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {hint && !error ? (
        <p id={hintId} className="text-xs text-[#6B7280]">
          {hint}
        </p>
      ) : null}

      {error ? (
        <p id={errorId} className="text-xs font-medium text-[#111111]">
          {error}
        </p>
      ) : null}
    </div>
  )
}
