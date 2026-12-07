import { AlertCircle, Info } from 'lucide-react'

export default function StatusBanner({ tone = 'info', title, message }) {
  if (!message) return null

  const isError = tone === 'error'
  const Icon = isError ? AlertCircle : Info

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className={`flex items-start gap-2.5 rounded-lg border p-3 text-sm ${
        isError
          ? 'border-[#111111] bg-[#F9FAFB] text-[#111111]'
          : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#374151]'
      }`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]" aria-hidden="true" />
      <div className="min-w-0">
        {title ? (
          <p className="font-medium text-[#111111]">{title}</p>
        ) : null}
        <p className={title ? 'mt-0.5 text-xs leading-relaxed text-[#4B5563]' : 'text-xs leading-relaxed'}>
          {message}
        </p>
      </div>
    </div>
  )
}
