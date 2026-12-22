import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  Building2,
  Landmark,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Settings,
  UserX,
  X,
} from 'lucide-react'
import { useSuperAdminAuth } from '../../hooks/useSuperAdminAuth'
import { prefetchRouteByPath } from '../../utils/routeLoaders'
import { PageContentSkeleton } from '../ui/DataStates'
import {
  LayoutPersistenceContext,
  usePersistentLayout,
} from '../ui/LayoutPersistenceContext'

const SUPER_ADMIN_NAV_ITEMS = [
  {
    label: 'Dashboard',
    to: '/super-admin/dashboard',
    icon: LayoutDashboard,
    end: true,
  },
  {
    label: 'Companies',
    to: '/super-admin/companies',
    icon: Building2,
  },
  {
    label: 'Account Deletion Requests',
    to: '/super-admin/deletion-requests',
    icon: UserX,
  },
  {
    label: 'Settings',
    to: '/super-admin/settings',
    icon: Settings,
  },
]

function SidebarContent({ onNavigate, onLogout, isLoggingOut }) {
  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-[#E5E7EB] px-5">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#111111] text-white"
          aria-hidden="true"
        >
          <Landmark className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[#111111]">
            Loan Pro Platform
          </p>
          <p className="truncate text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
            Super Admin Portal
          </p>
        </div>
      </div>

      <nav
        aria-label="Super Admin navigation"
        className="flex-1 overflow-y-auto p-3"
      >
        <ul className="flex flex-col gap-1">
          {SUPER_ADMIN_NAV_ITEMS.map(({ label, to, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                onClick={onNavigate}
                onMouseEnter={() => prefetchRouteByPath(to)}
                onFocus={() => prefetchRouteByPath(to)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] ${
                    isActive
                      ? 'bg-[#111111] text-white'
                      : 'text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111111]'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className="border-t border-[#E5E7EB] p-3">
        <button
          type="button"
          onClick={onLogout}
          disabled={isLoggingOut}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-[#4B5563] transition-colors hover:bg-[#F3F4F6] hover:text-[#111111] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isLoggingOut ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {isLoggingOut ? 'Signing out...' : 'Logout'}
          </span>
        </button>
      </div>
    </div>
  )
}

function SuperAdminShellFrame({ title, children }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const { superAdmin, signOutSuperAdmin } = useSuperAdminAuth()
  const navigate = useNavigate()

  useEffect(() => {
    if (!mobileMenuOpen) return undefined
    const handleKey = (e) => {
      if (e.key === 'Escape') setMobileMenuOpen(false)
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [mobileMenuOpen])

  const handleLogout = async () => {
    if (isLoggingOut) return
    setIsLoggingOut(true)
    try {
      await signOutSuperAdmin()
      navigate('/super-admin/login', { replace: true })
    } finally {
      setIsLoggingOut(false)
    }
  }

  return (
    <div className="flex min-h-screen bg-[#FAFAFA] text-[#111111]">
      <aside className="hidden w-64 shrink-0 border-r border-[#E5E7EB] bg-white lg:block">
        <div className="sticky top-0 h-screen">
          <SidebarContent
            onLogout={handleLogout}
            isLoggingOut={isLoggingOut}
          />
        </div>
      </aside>

      {mobileMenuOpen ? (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Super Admin menu"
        >
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 flex w-64 max-w-[80vw] flex-col border-r border-[#E5E7EB] bg-white">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-4 right-3 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#4B5563] hover:text-[#111111]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            <SidebarContent
              onNavigate={() => setMobileMenuOpen(false)}
              onLogout={handleLogout}
              isLoggingOut={isLoggingOut}
            />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111111] hover:bg-[#F3F4F6] lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <h1 className="truncate text-base font-semibold text-[#111111] sm:text-lg">
              {title}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-medium text-[#111111]">
                {superAdmin?.fullName || 'Platform Super Admin'}
              </p>
              <p className="text-[11px] text-[#6B7280]">
                {superAdmin?.username ? `@${superAdmin.username}` : 'Super Admin'}
              </p>
            </div>
            <span className="inline-flex items-center rounded-md border border-[#111111] bg-[#111111] px-2 py-0.5 text-[11px] font-medium text-white">
              SUPER ADMIN
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  )
}

export function PersistentSuperAdminShell() {
  const [layoutMeta, setLayoutMeta] = useState({ title: '' })

  return (
    <LayoutPersistenceContext.Provider value={setLayoutMeta}>
      <SuperAdminShellFrame title={layoutMeta.title}>
        <Suspense fallback={<PageContentSkeleton />}>
          <Outlet />
        </Suspense>
      </SuperAdminShellFrame>
    </LayoutPersistenceContext.Provider>
  )
}

export default function SuperAdminLayout({ title = '', children }) {
  const setPersistentMeta = usePersistentLayout()

  useEffect(() => {
    if (!setPersistentMeta) return
    setPersistentMeta((prev) => (prev.title === title ? prev : { title }))
  }, [setPersistentMeta, title])

  if (setPersistentMeta) {
    return children
  }

  return <SuperAdminShellFrame title={title}>{children}</SuperAdminShellFrame>
}
