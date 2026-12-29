import { Loader2, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react'
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useSuperAdminAuth } from '../../hooks/useSuperAdminAuth'

export default function SuperAdminProtectedRoute() {
  const {
    superAdmin,
    isAuthReady,
    sessionRestoreError,
    retryRestoreSession,
    signOutSuperAdmin,
  } = useSuperAdminAuth()
  const location = useLocation()
  const navigate = useNavigate()

  if (!isAuthReady) {
    return (
      <div className="lp-app-canvas flex min-h-screen items-center justify-center bg-white text-[#111111]">
        <div
          role="status"
          className="flex items-center gap-2 text-sm text-[#4B5563]"
        >
          <Loader2
            className="h-4 w-4 animate-spin text-[#111111]"
            aria-hidden="true"
          />
          <span>Verifying Super Admin session...</span>
        </div>
      </div>
    )
  }

  if (!superAdmin && sessionRestoreError) {
    return (
      <div className="lp-app-canvas flex min-h-screen items-center justify-center bg-white px-4 text-[#111111]">
        <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] bg-white p-8 text-center">
          <div
            className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#111111] bg-[#FAFAFA] text-[#111111]"
            aria-hidden="true"
          >
            <WifiOff className="h-5 w-5" />
          </div>
          <h1 className="text-lg font-semibold text-[#111111]">
            Connection Unavailable
          </h1>
          <p className="mt-1.5 text-sm text-[#4B5563]">{sessionRestoreError}</p>
          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={retryRestoreSession}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry Connection
            </button>
            <button
              type="button"
              onClick={async () => {
                await signOutSuperAdmin()
                navigate('/super-admin/login', { replace: true })
              }}
              className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111]"
            >
              Back to Sign In
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!superAdmin) {
    return (
      <Navigate to="/super-admin/login" replace state={{ from: location }} />
    )
  }

  if (superAdmin.role !== 'Super Admin' || superAdmin.scope !== 'platform') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white px-4 text-[#111111]">
        <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] bg-white p-8 text-center">
          <div
            className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#111111] bg-[#111111] text-white"
            aria-hidden="true"
          >
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-semibold text-[#111111]">
            Access Denied
          </h1>
          <p className="mt-1.5 text-sm text-[#4B5563]">
            Platform Super Admin authorization is required for this portal.
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            <Link
              to="/super-admin/login"
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626]"
            >
              Super Admin Login
            </Link>
            <button
              type="button"
              onClick={signOutSuperAdmin}
              className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111]"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    )
  }

  return <Outlet />
}
