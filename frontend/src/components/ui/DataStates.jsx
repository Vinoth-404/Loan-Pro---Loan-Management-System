import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react'
import { APP_UI } from './layoutTokens'

export function AppLoadingState({ message = 'Loading...' }) {
  return (
    <div role="status" className={`${APP_UI.stateBox} text-xs text-[#6B7280]`}>
      <div className="inline-flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        <span>{message}</span>
      </div>
    </div>
  )
}

export function PageContentSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading module"
      className="space-y-6 animate-pulse"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="rounded-xl border border-[#E5E7EB] bg-white p-5"
          >
            <div className="h-3 w-24 rounded bg-[#E5E7EB]" />
            <div className="mt-3 h-7 w-32 rounded bg-[#F3F4F6]" />
            <div className="mt-2 h-2.5 w-20 rounded bg-[#F3F4F6]" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] pb-4">
          <div className="h-9 w-64 rounded-lg bg-[#F3F4F6]" />
          <div className="flex gap-2">
            <div className="h-9 w-28 rounded-lg bg-[#F3F4F6]" />
            <div className="h-9 w-28 rounded-lg bg-[#F3F4F6]" />
          </div>
        </div>
        <div className="mt-4 space-y-3">
          {[0, 1, 2, 3, 4].map((row) => (
            <div
              key={row}
              className="h-10 w-full rounded-lg bg-[#F9FAFB]"
            />
          ))}
        </div>
      </div>
    </div>
  )
}

export function AppErrorState({ message, onRetry }) {
  return (
    <div className={APP_UI.stateBox}>
      <AlertTriangle
        className="mb-2 h-6 w-6 text-[#111111]"
        aria-hidden="true"
      />
      <p className="text-sm font-medium text-[#111111]">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] sm:h-9 sm:px-3"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      ) : null}
    </div>
  )
}

export function AppEmptyState({
  icon: Icon = Inbox,
  message = 'No records found.',
  action = null,
}) {
  return (
    <div className={`${APP_UI.stateBox} text-[#6B7280]`}>
      <Icon className="mb-2.5 h-6 w-6 text-[#9CA3AF]" aria-hidden="true" />
      <p className="text-sm font-medium text-[#111111]">{message}</p>
      {action}
    </div>
  )
}
