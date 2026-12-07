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
          className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#111111] px-3 text-xs font-medium text-white hover:bg-[#262626]"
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
