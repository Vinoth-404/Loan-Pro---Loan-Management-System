import { Check, Circle } from 'lucide-react'

const SEGMENTS = [1, 2, 3, 4]

export default function PasswordStrengthMeter({ evaluation }) {
  const { checks, passedCount, strengthLabel } = evaluation

  const activeSegments =
    passedCount === 0
      ? 0
      : passedCount <= 2
        ? 1
        : passedCount === 3
          ? 2
          : passedCount === 4
            ? 3
            : 4

  return (
    <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#4B5563]">
          Password strength
        </span>
        <span className="text-xs font-semibold text-[#111111]">
          {strengthLabel}
        </span>
      </div>

      <div
        className="mt-2 grid grid-cols-4 gap-1.5"
        aria-hidden="true"
      >
        {SEGMENTS.map((segment) => {
          const isFilled = segment <= activeSegments
          const fillClass = !isFilled
            ? 'bg-[#E5E7EB]'
            : activeSegments <= 2
              ? 'bg-[#6B7280]'
              : 'bg-[#111111]'

          return (
            <div
              key={segment}
              className={`h-1.5 rounded-full transition-colors ${fillClass}`}
            />
          )
        })}
      </div>

      <ul className="mt-3 flex flex-col gap-1.5" aria-label="Password requirements">
        {checks.map((rule) => (
          <li
            key={rule.key}
            className={`flex items-center gap-2 text-xs ${
              rule.passed ? 'font-medium text-[#111111]' : 'text-[#6B7280]'
            }`}
          >
            {rule.passed ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-[#111111]" aria-hidden="true" />
            ) : (
              <Circle className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
            )}
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
