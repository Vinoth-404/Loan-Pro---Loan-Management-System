import { Loader2, ShieldAlert } from 'lucide-react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'

export default function ProtectedRoute({ allowedRoles }) {
  const { user, isAuthReady, signOut } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  if (!isAuthReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white text-[#111111]">
        <div role="status" className="flex items-center gap-2 text-sm text-[#4B5563]">
          <Loader2 className="h-4 w-4 animate-spin text-[#111111]" aria-hidden="true" />
          <span>Verifying session...</span>
        </div>
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/" replace state={{ from: location }} />
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    const handleSignOut = async () => {
      await signOut()
      navigate('/', { replace: true })
    }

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
            Your account ({user.role}) does not have permission to view the Admin
            Dashboard.
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
          >
            Sign Out
          </button>
        </div>
      </div>
    )
  }

  return <Outlet />
}
