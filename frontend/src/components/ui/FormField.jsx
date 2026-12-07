export default function FormField({
  id,
  name,
  label,
  type = 'text',
  value,
  onChange,
  onBlur,
  error,
  hint,
  required = false,
  autoComplete,
  inputMode,
  enterKeyHint,
  autoCapitalize,
  autoCorrect,
  spellCheck,
  maxLength,
  disabled = false,
  compact = false,
  inputRef,
}) {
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

      <input
        ref={inputRef}
        id={id}
        name={name || id}
        type={type}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        required={required}
        disabled={disabled}
        autoComplete={autoComplete}
        inputMode={inputMode}
        enterKeyHint={enterKeyHint}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        spellCheck={spellCheck}
        maxLength={maxLength}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        className={`w-full rounded-lg border bg-white text-[#111111] placeholder:text-[#9CA3AF] transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#F9FAFB] disabled:text-[#9CA3AF] ${
          compact ? 'h-10 px-3 text-sm' : 'h-11 px-3.5 text-base sm:text-sm'
        } ${
          error
            ? 'border-[#111111]'
            : 'border-[#E5E7EB] hover:border-[#9CA3AF] focus:border-[#111111]'
        }`}
      />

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
