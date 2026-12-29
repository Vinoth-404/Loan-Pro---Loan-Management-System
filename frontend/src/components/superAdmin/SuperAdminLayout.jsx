import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  Building2,
  Landmark,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldAlert,
  UserX,
  WifiOff,
  X,
} from 'lucide-react'
import { useSuperAdminAuth } from '../../hooks/useSuperAdminAuth'
import { prefetchRouteByPath } from '../../utils/routeLoaders'
import { PageContentSkeleton } from '../ui/DataStates'
import {
  LayoutPersistenceContext,
  usePersistentLayout,
} from '../ui/LayoutPersistenceContext'
import ThemeToggleButton from '../ui/ThemeToggleButton'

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
    label: 'Company Closure Requests',
    to: '/super-admin/closure-requests',
    icon: ShieldAlert,
  },
  {
    label: 'Settings',
    to: '/super-admin/settings',
    icon: Settings,
  },
]

function SidebarContent({ onNavigate, onLogout, isLoggingOut }) {
  return (
    <div className="lp-app-sidebar flex h-full flex-col bg-white">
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
                  `flex min-h-[44px] lg:min-h-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] ${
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

      <div className="border-t border-[#E5E7EB] p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => {
            onNavigate?.()
            onLogout()
          }}
          disabled={isLoggingOut}
          className="flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-[#4B5563] transition-colors hover:bg-[#F3F4F6] hover:text-[#111111] disabled:cursor-not-allowed disabled:opacity-50 lg:h-auto lg:py-2.5"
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
  const [tabletSidebarCollapsed, setTabletSidebarCollapsed] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const {
    superAdmin,
    signOutSuperAdmin,
    sessionConnectionIssue,
    retryConnection,
  } = useSuperAdminAuth()
  const navigate = useNavigate()

  useEffect(() => {
    if (!mobileMenuOpen) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKey = (e) => {
      if (e.key === 'Escape') setMobileMenuOpen(false)
    }
    window.addEventListener('keydown', handleKey)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKey)
    }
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
    <div className="lp-app-canvas flex min-h-dvh overflow-x-clip bg-[#FAFAFA] text-[#111111]">
      <aside
        className={`hidden ${
          tabletSidebarCollapsed ? 'xl:block' : 'lg:block'
        } lp-app-sidebar lg:w-64 lg:shrink-0 lg:border-r lg:border-[#E5E7EB] lg:bg-white`}
      >
        <div className="sticky top-0 h-dvh">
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
          <div className="lp-app-sidebar relative z-10 flex w-[min(85vw,300px)] flex-col border-r border-[#E5E7EB] bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-2.5 right-3 inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#4B5563] hover:text-[#111111]"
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
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-2 border-b border-[#E5E7EB] bg-white px-3 pt-[env(safe-area-inset-top)] sm:gap-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111111] hover:bg-[#F3F4F6] lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setTabletSidebarCollapsed((prev) => !prev)}
              aria-label={
                tabletSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'
              }
              aria-pressed={tabletSidebarCollapsed}
              className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111111] hover:bg-[#F3F4F6] lg:inline-flex xl:hidden"
            >
              {tabletSidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <h1 className="truncate text-base font-semibold text-[#111111] sm:text-lg">
              {title}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <ThemeToggleButton />
            <div className="hidden text-right sm:block">
              <p className="text-xs font-medium text-[#111111]">
                {superAdmin?.fullName || 'Platform Super Admin'}
              </p>
              <p className="text-[11px] text-[#6B7280]">
                {superAdmin?.username ? `@${superAdmin.username}` : 'Super Admin'}
              </p>
            </div>
            <span className="inline-flex items-center rounded-md border border-[#111111] bg-[#111111] px-2 py-0.5 text-[10px] font-medium text-white sm:text-[11px]">
              SUPER ADMIN
            </span>
          </div>
        </header>

        <main className="min-w-0 flex-1 p-3 sm:p-6 lg:p-8">
          {sessionConnectionIssue ? (
            <div
              role="status"
              className="mx-auto mb-4 flex max-w-7xl flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-white px-4 py-2.5 text-xs text-[#111111]"
            >
              <div className="flex items-center gap-2">
                <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#4B5563]" aria-hidden="true" />
                <span>{sessionConnectionIssue}</span>
              </div>
              <button
                type="button"
                onClick={retryConnection}
                className="inline-flex h-8 shrink-0 items-center rounded-lg border border-[#111111] bg-white px-3 text-[11px] font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6]"
              >
                Retry Now
              </button>
            </div>
          ) : null}
          {children}
        </main>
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
