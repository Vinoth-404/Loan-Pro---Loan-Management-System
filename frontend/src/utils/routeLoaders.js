import { lazy } from 'react'

export const loadRegisterPage = () => import('../pages/RegisterPage')
export const loadForgotPasswordPage = () => import('../pages/ForgotPasswordPage')
export const loadSetupPage = () => import('../pages/SetupPage')

export const loadAdminDashboardPage = () => import('../pages/AdminDashboardPage')
export const loadManagerDashboardPage = () => import('../pages/ManagerDashboardPage')
export const loadCustomersPage = () => import('../pages/CustomersPage')
export const loadCustomerProfilePage = () => import('../pages/CustomerProfilePage')
export const loadMyCustomersPage = () => import('../pages/MyCustomersPage')
export const loadLoansPage = () => import('../pages/LoansPage')
export const loadLoanDetailsPage = () => import('../pages/LoanDetailsPage')
export const loadCollectionsPage = () => import('../pages/CollectionsPage')
export const loadCollectorFieldOperationsPage = () =>
  import('../pages/CollectorFieldOperationsPage')
export const loadAccountsPage = () => import('../pages/AccountsPage')
export const loadStaffManagementPage = () => import('../pages/StaffManagementPage')
export const loadMasterDataPage = () => import('../pages/MasterDataPage')
export const loadNotificationsPage = () => import('../pages/NotificationsPage')
export const loadSettingsPage = () => import('../pages/SettingsPage')
export const loadModulePlaceholderPage = () => import('../pages/ModulePlaceholderPage')

export const loadCustomerDashboardPage = () => import('../pages/CustomerDashboardPage')
export const loadCustomerEmiSchedulePage = () => import('../pages/CustomerEmiSchedulePage')
export const loadCustomerPaymentsPage = () => import('../pages/CustomerPaymentsPage')
export const loadCustomerNotificationsPage = () => import('../pages/CustomerNotificationsPage')
export const loadCustomerHelpPage = () => import('../pages/CustomerHelpPage')
export const loadSupportRequestsPage = () => import('../pages/SupportRequestsPage')

export const loadCollectorDashboardPage = () => import('../pages/CollectorDashboardPage')
export const loadCollectorNotificationsPage = () => import('../pages/CollectorNotificationsPage')
export const loadCollectorProfilePage = () => import('../pages/CollectorProfilePage')

export const loadReportsHubPage = () => import('../pages/ReportsHubPage')
export const loadLoanReportPage = () => import('../pages/reports/LoanReportPage')
export const loadCollectionReportPage = () => import('../pages/reports/CollectionReportPage')
export const loadPendingOverdueReportPage = () => import('../pages/reports/PendingOverdueReportPage')
export const loadIncomeReportPage = () => import('../pages/reports/IncomeReportPage')
export const loadExpenseReportPage = () => import('../pages/reports/ExpenseReportPage')
export const loadProfitLossReportPage = () => import('../pages/reports/ProfitLossReportPage')
export const loadCustomerReportPage = () => import('../pages/reports/CustomerReportPage')
export const loadCollectorPerformanceReportPage = () =>
  import('../pages/reports/CollectorPerformanceReportPage')

export const loadSuperAdminLoginPage = () => import('../pages/superAdmin/SuperAdminLoginPage')
export const loadSuperAdminDashboardPage = () => import('../pages/superAdmin/SuperAdminDashboardPage')
export const loadSuperAdminCompaniesPage = () => import('../pages/superAdmin/SuperAdminCompaniesPage')
export const loadSuperAdminDeletionRequestsPage = () =>
  import('../pages/superAdmin/SuperAdminDeletionRequestsPage')
export const loadSuperAdminClosureRequestsPage = () =>
  import('../pages/superAdmin/SuperAdminClosureRequestsPage')
export const loadSuperAdminSettingsPage = () => import('../pages/superAdmin/SuperAdminSettingsPage')

export const RegisterPage = lazy(loadRegisterPage)
export const ForgotPasswordPage = lazy(loadForgotPasswordPage)
export const SetupPage = lazy(loadSetupPage)

export const AdminDashboardPage = lazy(loadAdminDashboardPage)
export const ManagerDashboardPage = lazy(loadManagerDashboardPage)
export const CustomersPage = lazy(loadCustomersPage)
export const CustomerProfilePage = lazy(loadCustomerProfilePage)
export const MyCustomersPage = lazy(loadMyCustomersPage)
export const LoansPage = lazy(loadLoansPage)
export const LoanDetailsPage = lazy(loadLoanDetailsPage)
export const CollectionsPage = lazy(loadCollectionsPage)
export const CollectorFieldOperationsPage = lazy(loadCollectorFieldOperationsPage)
export const AccountsPage = lazy(loadAccountsPage)
export const StaffManagementPage = lazy(loadStaffManagementPage)
export const MasterDataPage = lazy(loadMasterDataPage)
export const NotificationsPage = lazy(loadNotificationsPage)
export const SettingsPage = lazy(loadSettingsPage)
export const ModulePlaceholderPage = lazy(loadModulePlaceholderPage)

export const CustomerDashboardPage = lazy(loadCustomerDashboardPage)
export const CustomerEmiSchedulePage = lazy(loadCustomerEmiSchedulePage)
export const CustomerPaymentsPage = lazy(loadCustomerPaymentsPage)
export const CustomerNotificationsPage = lazy(loadCustomerNotificationsPage)
export const CustomerHelpPage = lazy(loadCustomerHelpPage)
export const SupportRequestsPage = lazy(loadSupportRequestsPage)

export const CollectorDashboardPage = lazy(loadCollectorDashboardPage)
export const CollectorNotificationsPage = lazy(loadCollectorNotificationsPage)
export const CollectorProfilePage = lazy(loadCollectorProfilePage)

export const ReportsHubPage = lazy(loadReportsHubPage)
export const LoanReportPage = lazy(loadLoanReportPage)
export const CollectionReportPage = lazy(loadCollectionReportPage)
export const PendingOverdueReportPage = lazy(loadPendingOverdueReportPage)
export const IncomeReportPage = lazy(loadIncomeReportPage)
export const ExpenseReportPage = lazy(loadExpenseReportPage)
export const ProfitLossReportPage = lazy(loadProfitLossReportPage)
export const CustomerReportPage = lazy(loadCustomerReportPage)
export const CollectorPerformanceReportPage = lazy(loadCollectorPerformanceReportPage)

export const SuperAdminLoginPage = lazy(loadSuperAdminLoginPage)
export const SuperAdminDashboardPage = lazy(loadSuperAdminDashboardPage)
export const SuperAdminCompaniesPage = lazy(loadSuperAdminCompaniesPage)
export const SuperAdminDeletionRequestsPage = lazy(loadSuperAdminDeletionRequestsPage)
export const SuperAdminClosureRequestsPage = lazy(loadSuperAdminClosureRequestsPage)
export const SuperAdminSettingsPage = lazy(loadSuperAdminSettingsPage)

const prefetchedPaths = new Set()

const ROUTE_PREFETCH_MAP = [
  { match: (p) => p === '/dashboard', load: loadAdminDashboardPage },
  { match: (p) => p === '/manager/dashboard', load: loadManagerDashboardPage },
  { match: (p) => p.endsWith('/reports'), load: loadReportsHubPage },
  { match: (p) => p.endsWith('/reports/loans'), load: loadLoanReportPage },
  { match: (p) => p.endsWith('/reports/collections'), load: loadCollectionReportPage },
  { match: (p) => p.endsWith('/reports/pending-overdue'), load: loadPendingOverdueReportPage },
  { match: (p) => p.endsWith('/reports/income'), load: loadIncomeReportPage },
  { match: (p) => p.endsWith('/reports/expenses'), load: loadExpenseReportPage },
  { match: (p) => p.endsWith('/reports/profit-loss'), load: loadProfitLossReportPage },
  { match: (p) => p.endsWith('/reports/customers'), load: loadCustomerReportPage },
  { match: (p) => p.endsWith('/reports/collector-performance'), load: loadCollectorPerformanceReportPage },
  { match: (p) => p.endsWith('/my-customers'), load: loadMyCustomersPage },
  { match: (p) => p.endsWith('/customers'), load: loadCustomersPage },
  { match: (p) => p.endsWith('/loans'), load: loadLoansPage },
  { match: (p) => p.endsWith('/collections'), load: loadCollectionsPage },
  { match: (p) => p.endsWith('/field-operations'), load: loadCollectorFieldOperationsPage },
  { match: (p) => p.includes('/accounts'), load: loadAccountsPage },
  { match: (p) => p.endsWith('/staff'), load: loadStaffManagementPage },
  { match: (p) => p.endsWith('/master-data'), load: loadMasterDataPage },
  { match: (p) => p.endsWith('/settings'), load: loadSettingsPage },
  { match: (p) => p.endsWith('/my-dashboard'), load: loadCustomerDashboardPage },
  { match: (p) => p.endsWith('/emi-schedule'), load: loadCustomerEmiSchedulePage },
  { match: (p) => p.endsWith('/my-profile'), load: loadCustomerProfilePage },
  { match: (p) => p.endsWith('/payments'), load: loadCustomerPaymentsPage },
  { match: (p) => p.endsWith('/support'), load: loadSupportRequestsPage },
  { match: (p) => p === '/manager/notifications', load: loadNotificationsPage },
  { match: (p) => p.endsWith('/notifications'), load: loadCustomerNotificationsPage },
  { match: (p) => p.endsWith('/help'), load: loadCustomerHelpPage },
  { match: (p) => p.endsWith('/collector-dashboard'), load: loadCollectorDashboardPage },
  { match: (p) => p.endsWith('/collector-notifications'), load: loadCollectorNotificationsPage },
  { match: (p) => p === '/dashboard/profile', load: loadCollectorProfilePage },
  { match: (p) => p === '/super-admin/dashboard', load: loadSuperAdminDashboardPage },
  { match: (p) => p === '/super-admin/companies', load: loadSuperAdminCompaniesPage },
  { match: (p) => p === '/super-admin/deletion-requests', load: loadSuperAdminDeletionRequestsPage },
  { match: (p) => p === '/super-admin/closure-requests', load: loadSuperAdminClosureRequestsPage },
  { match: (p) => p === '/super-admin/settings', load: loadSuperAdminSettingsPage },
]

export function prefetchRouteByPath(pathname) {
  if (!pathname || prefetchedPaths.has(pathname)) return
  const entry = ROUTE_PREFETCH_MAP.find((r) => r.match(pathname))
  if (!entry) return
  prefetchedPaths.add(pathname)
  entry.load().catch(() => {
    prefetchedPaths.delete(pathname)
  })
}

export function scheduleIdlePrefetch(paths = []) {
  if (typeof window === 'undefined' || !paths.length) return undefined
  const run = () => {
    for (const path of paths) {
      prefetchRouteByPath(path)
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 1200 })
    return () => window.cancelIdleCallback?.(id)
  }
  const timer = window.setTimeout(run, 350)
  return () => window.clearTimeout(timer)
}
