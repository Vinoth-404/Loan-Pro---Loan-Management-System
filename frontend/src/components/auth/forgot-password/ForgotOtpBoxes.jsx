import { useRef } from 'react'

const OTP_LENGTH = 6

export default function ForgotOtpBoxes({
  value = '',
  onChange,
  disabled = false,
  hasError = false,
  describedBy,
  firstInputRef,
}) {
  const inputRefs = useRef([])
  const digits = Array.from({ length: OTP_LENGTH }, (_, idx) => value[idx] || '')

  const setBoxRef = (idx) => (el) => {
    inputRefs.current[idx] = el
    if (idx === 0 && firstInputRef) {
      firstInputRef.current = el
    }
  }

  const focusBox = (idx) => {
    const clamped = Math.max(0, Math.min(OTP_LENGTH - 1, idx))
    inputRefs.current[clamped]?.focus()
  }

  const commitDigits = (nextDigits) => {
    onChange(nextDigits.join('').slice(0, OTP_LENGTH))
  }

  const handleChange = (idx) => (event) => {
    const raw = event.target.value.replace(/\D/g, '')
    if (!raw) {
      const next = [...digits]
      next[idx] = ''
      commitDigits(next)
      return
    }

    const next = [...digits]
    if (raw.length === 1) {
      next[idx] = raw
      commitDigits(next)
      if (idx < OTP_LENGTH - 1) {
        focusBox(idx + 1)
      }
      return
    }

    // Handle multi-character autofill or SMS one-time-code fill
    const chars = raw.slice(0, OTP_LENGTH).split('')
    const startIdx = chars.length === OTP_LENGTH ? 0 : idx
    chars.forEach((char, offset) => {
      if (startIdx + offset < OTP_LENGTH) {
        next[startIdx + offset] = char
      }
    })
    commitDigits(next)
    focusBox(Math.min(startIdx + chars.length, OTP_LENGTH - 1))
  }

  const handleKeyDown = (idx) => (event) => {
    if (event.key === 'Backspace') {
      event.preventDefault()
      const next = [...digits]
      if (next[idx]) {
        next[idx] = ''
        commitDigits(next)
      } else if (idx > 0) {
        next[idx - 1] = ''
        commitDigits(next)
        focusBox(idx - 1)
      }
      return
    }

    if (event.key === 'ArrowLeft' && idx > 0) {
      event.preventDefault()
      focusBox(idx - 1)
      return
    }

    if (event.key === 'ArrowRight' && idx < OTP_LENGTH - 1) {
      event.preventDefault()
      focusBox(idx + 1)
    }
  }

  const handlePaste = (idx) => (event) => {
    event.preventDefault()
    const pasted = event.clipboardData
      .getData('text')
      .replace(/\D/g, '')
      .slice(0, OTP_LENGTH)

    if (!pasted) return

    const next = [...digits]
    const startIdx = pasted.length === OTP_LENGTH ? 0 : idx
    pasted.split('').forEach((char, offset) => {
      if (startIdx + offset < OTP_LENGTH) {
        next[startIdx + offset] = char
      }
    })
    commitDigits(next)
    focusBox(Math.min(startIdx + pasted.length - 1, OTP_LENGTH - 1))
  }

  return (
    <div
      role="group"
      aria-label="6-digit OTP verification code"
      aria-describedby={describedBy}
      className="grid grid-cols-6 gap-2"
    >
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={setBoxRef(idx)}
          id={`forgot-otp-digit-${idx + 1}`}
          name={`otpDigit${idx + 1}`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
          maxLength={idx === 0 ? OTP_LENGTH : 1}
          value={digit}
          disabled={disabled}
          onChange={handleChange(idx)}
          onKeyDown={handleKeyDown(idx)}
          onPaste={handlePaste(idx)}
          onFocus={(e) => e.target.select()}
          aria-label={`OTP digit ${idx + 1} of ${OTP_LENGTH}`}
          aria-invalid={hasError ? 'true' : undefined}
          className={`h-12 w-full rounded-lg border bg-white text-center text-base font-semibold text-[#111111] transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#F9FAFB] disabled:text-[#9CA3AF] ${
            hasError
              ? 'border-[#111111]'
              : 'border-[#E5E7EB] hover:border-[#9CA3AF] focus:border-[#111111]'
          }`}
        />
      ))}
    </div>
  )
}
