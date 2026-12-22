import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell,
  BookOpen,
  CalendarCheck,
  Database,
  FileBarChart,
  HelpCircle,
  Landmark,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Settings,
  UserCheck,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useSettings } from '../../hooks/useSettings'
import {
  getPortalBasePath,
  hasModuleAccess,
  rewritePortalPath,
} from '../../utils/portalPaths'
import { prefetchRouteByPath } from '../../utils/routeLoaders'
import { PageContentSkeleton } from '../ui/DataStates'
import {
  LayoutPersistenceContext,
  usePersistentLayout,
} from '../ui/LayoutPersistenceContext'

const MODULE_SIDEBAR_ITEMS = [
  {
    moduleKey: 'dashboard',
    label: 'Dashboard',
    to: '/dashboard',
    icon: LayoutDashboard,
    end: true,
  },
  { moduleKey: 'customers', label: 'Customers', to: '/dashboard/customers', icon: Users },
  { moduleKey: 'loans', label: 'Loans', to: '/dashboard/loans', icon: Wallet },
  {
    moduleKey: 'collections',
    label: 'Collections',
    to: '/dashboard/collections',
    icon: CalendarCheck,
  },
  {
    moduleKey: 'accounts',
    label: 'Accounts',
    to: '/dashboard/accounts/transactions',
    activePrefix: '/dashboard/accounts',
    icon: BookOpen,
  },
  { moduleKey: 'staff', label: 'Staff Management', to: '/dashboard/staff', icon: UserCog },
  {
    moduleKey: 'reports',
    label: 'Reports',
    to: '/dashboard/reports',
    activePrefix: '/dashboard/reports',
    icon: FileBarChart,
  },
  { moduleKey: 'master_data', label: 'Master Data', to: '/dashboard/master-data', icon: Database },
  { moduleKey: 'settings', label: 'Settings', to: '/dashboard/settings', icon: Settings },
]

const COLLECTOR_SIDEBAR_ITEMS = [
  { label: 'Dashboard', to: '/dashboard/collector-dashboard', icon: LayoutDashboard },
  { label: 'My Customers', to: '/dashboard/my-customers', icon: Users },
  { label: 'Loans', to: '/dashboard/loans', icon: Wallet },
  { label: 'Collections', to: '/dashboard/collections', icon: CalendarCheck },
  {
    label: 'Reports',
    to: '/dashboard/reports',
    activePrefix: '/dashboard/reports',
    icon: FileBarChart,
  },
  {
    label: 'Notifications',
    to: '/dashboard/collector-notifications',
    icon: Bell,
  },
  { label: 'Profile & Security', to: '/dashboard/profile', icon: UserCheck },
]

const CUSTOMER_SIDEBAR_ITEMS = [
  { label: 'Dashboard', to: '/dashboard/my-dashboard', icon: LayoutDashboard },
  { label: 'My Profile', to: '/dashboard/my-profile', icon: UserCheck },
  { label: 'My Loans', to: '/dashboard/loans', icon: Wallet },
  { label: 'Payments', to: '/dashboard/payments', icon: CalendarCheck },
  { label: 'Notifications', to: '/dashboard/notifications', icon: Bell },
  { label: 'Help & Support', to: '/dashboard/help', icon: HelpCircle },
]

const ACCOUNTS_SUBNAV_PATHS = [
  { label: 'Transactions', slug: 'transactions' },
  { label: 'Income', slug: 'income' },
  { label: 'Expenses', slug: 'expenses' },
  { label: 'Cash & Bank', slug: 'cash-bank' },
  { label: 'Profit & Loss', slug: 'profit-loss' },
]

function SidebarNav({ onNavigate, companyName, user }) {
  const { pathname } = useLocation()
  const userRole = user?.role
  const isCollector = userRole === 'Collector'
  const isManager = userRole === 'Manager'
  const isCustomer = userRole === 'Customer'
  const basePath = getPortalBasePath(userRole)
  const accountsPrefix = `${basePath}/accounts`
  const inAccounts =
    !isCollector && !isCustomer && pathname.startsWith(accountsPrefix)

  const navItems = isCollector
    ? COLLECTOR_SIDEBAR_ITEMS
    : isCustomer
      ? CUSTOMER_SIDEBAR_ITEMS
      : isManager
        ? MODULE_SIDEBAR_ITEMS.filter((item) =>
            hasModuleAccess(user, item.moduleKey)
          ).map((item) => ({
            ...item,
            to: rewritePortalPath(item.to, userRole),
            activePrefix: item.activePrefix
              ? rewritePortalPath(item.activePrefix, userRole)
              : undefined,
          }))
        : MODULE_SIDEBAR_ITEMS

  const consoleLabel = isCollector
    ? 'Collector Portal'
    : isCustomer
      ? 'Customer Portal'
      : isManager
        ? 'Manager Portal'
        : 'Admin Console'

  return (
    <div className="flex h-full flex-col bg-white">
      {/* Brand Header */}
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-[#E5E7EB] px-5">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#111111] text-white"
          aria-hidden="true"
        >
          <Landmark className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[#111111]">
            {companyName || 'Loan Pro Management'}
          </p>
          <p className="truncate text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
            {consoleLabel}
          </p>
        </div>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto p-3">
        <ul className="flex flex-col gap-1">
          {navItems.map(({ label, to, activePrefix, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                onClick={onNavigate}
                onMouseEnter={() => prefetchRouteByPath(to)}
                onFocus={() => prefetchRouteByPath(to)}
                className={({ isActive }) => {
                  const active =
                    isActive ||
                    (activePrefix ? pathname.startsWith(activePrefix) : false)
                  return `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] ${
                    active
                      ? 'bg-[#111111] text-white'
                      : 'text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111111]'
                  }`
                }}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </NavLink>
              {activePrefix === accountsPrefix && inAccounts ? (
                <ul className="mt-1 ml-7 flex flex-col gap-0.5 border-l border-[#E5E7EB] pl-2.5">
                  {ACCOUNTS_SUBNAV_PATHS.map((sub) => {
                    const subPath = `${accountsPrefix}/${sub.slug}`
                    return (
                      <li key={subPath}>
                        <NavLink
                          to={subPath}
                          onClick={onNavigate}
                          className={({ isActive }) =>
                            `block rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                              isActive
                                ? 'bg-[#F3F4F6] text-[#111111]'
                                : 'text-[#6B7280] hover:bg-[#FAFAFA] hover:text-[#111111]'
                            }`
                          }
                        >
                          {sub.label}
                        </NavLink>
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      </nav>
    </div>
  )
}

function AdminShellFrame({ title, companyName, children }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const { user, signOut } = useAuth()
  const { preferences } = useSettings()
  const navigate = useNavigate()
  const resolvedCompanyName =
    companyName || preferences.companyName || 'Loan Pro Management'

  useEffect(() => {
    if (!mobileMenuOpen) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mobileMenuOpen])

  const handleLogout = async () => {
    if (isLoggingOut) return
    setIsLoggingOut(true)
    try {
      await signOut()
      navigate('/', { replace: true })
    } finally {
      setIsLoggingOut(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#111111] lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden print:hidden lg:block lg:w-64 lg:shrink-0 lg:border-r lg:border-[#E5E7EB] lg:bg-white">
        <div className="sticky top-0 h-screen">
          <SidebarNav companyName={resolvedCompanyName} user={user} />
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/30"
            aria-hidden="true"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside
            id="mobile-admin-sidebar"
            aria-label="Mobile navigation"
            className="relative z-50 flex w-64 max-w-[80vw] flex-col border-r border-[#E5E7EB] bg-white"
          >
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-4 flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111111] hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            <SidebarNav
              companyName={resolvedCompanyName}
              user={user}
              onNavigate={() => setMobileMenuOpen(false)}
            />
          </aside>
        </div>
      ) : null}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white px-4 print:hidden sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-admin-sidebar"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111111] hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <h1 className="truncate text-lg font-semibold tracking-tight text-[#111111]">
              {title}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {user ? (
              <div className="hidden items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-1.5 sm:flex">
                <span className="max-w-[140px] truncate text-xs font-semibold text-[#111111]">
                  {user.fullName}
                </span>
                <span className="rounded bg-[#111111] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-white">
                  {user.role}
                </span>
              </div>
            ) : null}

            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#111111] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF]"
            >
              {isLoggingOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isLoggingOut ? 'Signing out...' : 'Logout'}</span>
            </button>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  )
}

export function PersistentAdminShell() {
  const [layoutMeta, setLayoutMeta] = useState({ title: '', companyName: '' })

  return (
    <LayoutPersistenceContext.Provider value={setLayoutMeta}>
      <AdminShellFrame
        title={layoutMeta.title}
        companyName={layoutMeta.companyName}
      >
        <Suspense fallback={<PageContentSkeleton />}>
          <Outlet />
        </Suspense>
      </AdminShellFrame>
    </LayoutPersistenceContext.Provider>
  )
}

export default function AdminLayout({ title = '', companyName = '', children }) {
  const setPersistentMeta = usePersistentLayout()

  useEffect(() => {
    if (!setPersistentMeta) return
    setPersistentMeta((prev) =>
      prev.title === title && prev.companyName === companyName
        ? prev
        : { title, companyName }
    )
  }, [setPersistentMeta, title, companyName])

  if (setPersistentMeta) {
    return children
  }

  return (
    <AdminShellFrame title={title} companyName={companyName}>
      {children}
    </AdminShellFrame>
  )
}
