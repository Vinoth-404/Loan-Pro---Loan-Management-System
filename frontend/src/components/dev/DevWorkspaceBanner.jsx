import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react'
import { getDevWorkspaceConfig } from '../../utils/devWorkspace'

export default function DevWorkspaceBanner() {
  const devWorkspace = getDevWorkspaceConfig()
  const [healthState, setHealthState] = useState({
    status: 'checking', // 'checking' | 'connected' | 'unavailable' | 'mismatch'
    detail: '',
  })

  useEffect(() => {
    if (!import.meta.env.DEV || !devWorkspace) return undefined
    const controller = new AbortController()

    ;(async () => {
      try {
        const res = await fetch(`${devWorkspace.apiBaseUrl}/health`, {
          signal: controller.signal,
          headers: {
            'X-LoanPro-Workspace': devWorkspace.role,
          },
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok && res.status === 403) {
          setHealthState({
            status: 'mismatch',
            detail:
              body?.message ||
              `Port ${devWorkspace.backendPort} rejected this ${devWorkspace.role} workspace.`,
          })
          return
        }
        if (
          body?.workspace?.role &&
          body.workspace.role !== devWorkspace.role
        ) {
          setHealthState({
            status: 'mismatch',
            detail: `Expected ${devWorkspace.label}, but port ${devWorkspace.backendPort} is running ${body.workspace.label}.`,
          })
          return
        }
        setHealthState({
          status: 'connected',
          detail: `Backend :${devWorkspace.backendPort} verified`,
        })
      } catch (error) {
        if (error?.name === 'AbortError') return
        setHealthState({
          status: 'unavailable',
          detail: `Expected ${devWorkspace.role} backend at ${devWorkspace.apiBaseUrl} is unavailable.`,
        })
      }
    })()

    return () => controller.abort()
  }, [devWorkspace])

  if (!import.meta.env.DEV || !devWorkspace) {
    return null
  }

  const isManager = devWorkspace.role === 'manager'
  const isError =
    healthState.status === 'unavailable' || healthState.status === 'mismatch'
  const hasBranchWarning =
    Array.isArray(devWorkspace.warnings) && devWorkspace.warnings.length > 0

  return (
    <div
      role="status"
      aria-label={devWorkspace.label}
      className={`sticky top-0 z-50 border-b px-3 py-1.5 text-xs ${
        isError
          ? 'border-[#111111] bg-[#111111] text-white'
          : isManager
            ? 'border-[#1F2937] bg-[#1F2937] text-white'
            : 'border-[#E5E7EB] bg-[#FAFAFA] text-[#111111]'
      }`}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold tracking-wider ${
              isError
                ? 'bg-white text-[#111111]'
                : isManager
                  ? 'bg-white text-[#111111]'
                  : 'bg-[#111111] text-white'
            }`}
          >
            {devWorkspace.label}
          </span>
          <span className="font-mono text-[11px] opacity-85">
            {devWorkspace.branch}
          </span>
          <span className="hidden opacity-45 sm:inline">|</span>
          <span className="font-mono text-[11px] opacity-85">
            UI :{devWorkspace.frontendPort} → API :{devWorkspace.backendPort}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasBranchWarning ? (
            <span className="inline-flex items-center gap-1 rounded border border-current/25 px-1.5 py-0.5 text-[11px] font-medium">
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              {devWorkspace.warnings[0]}
            </span>
          ) : null}

          {healthState.status === 'mismatch' ? (
            <span className="inline-flex items-center gap-1 font-semibold">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {healthState.detail}
            </span>
          ) : healthState.status === 'unavailable' ? (
            <span className="inline-flex items-center gap-1 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {healthState.detail}
            </span>
          ) : healthState.status === 'connected' ? (
            <span className="inline-flex items-center gap-1 opacity-85">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {healthState.detail}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  )
}
