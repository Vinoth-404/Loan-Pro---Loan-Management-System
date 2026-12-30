import { Suspense } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import ProtectedRoute from './components/auth/ProtectedRoute'
import SuperAdminProtectedRoute from './components/auth/SuperAdminProtectedRoute'
import { PersistentAdminShell } from './components/dashboard/AdminLayout'
import { PersistentSuperAdminShell } from './components/superAdmin/SuperAdminLayout'
import { AuthProvider } from './context/AuthContext'
import { SettingsProvider } from './context/SettingsContext'
import { SuperAdminAuthProvider } from './context/SuperAdminAuthContext'
import { ThemeProvider } from './context/ThemeContext'
import { useAuth } from './hooks/useAuth'
import { useSuperAdminAuth } from './hooks/useSuperAdminAuth'
import LoginPage from './pages/LoginPage'
import {
  AccountsPage,
  AdminDashboardPage,
  CollectionReportPage,
  CollectionsPage,
  CollectorDashboardPage,
  CollectorFieldOperationsPage,
  CollectorNotificationsPage,
  CollectorPerformanceReportPage,
  CollectorProfilePage,
  CustomerDashboardPage,
  CustomerEmiSchedulePage,
  CustomerHelpPage,
  CustomerNotificationsPage,
  CustomerPaymentsPage,
  CustomerProfilePage,
  CustomerReportPage,
  CustomersPage,
  ExpenseReportPage,
  ForgotPasswordPage,
  IncomeReportPage,
  LoanDetailsPage,
  LoanReportPage,
  LoansPage,
  MasterDataPage,
  ModulePlaceholderPage,
  MyCustomersPage,
  NotificationsPage,
  PendingOverdueReportPage,
  ProfitLossReportPage,
  RegisterPage,
  ReportsHubPage,
  SettingsPage,
  SetupPage,
  StaffManagementPage,
  SupportRequestsPage,
  SuperAdminClosureRequestsPage,
  SuperAdminCompaniesPage,
  SuperAdminDashboardPage,
  SuperAdminDeletionRequestsPage,
  SuperAdminLoginPage,
  SuperAdminSettingsPage,
} from './utils/routeLoaders'
import { getManagerDefaultRoute } from './utils/portalPaths'
import {
  buildPlatformScopeKey,
  buildTenantScopeKey,
} from './utils/queryCache'

function RouteScreenFallback() {
  return (
    <div className="lp-app-canvas flex min-h-screen items-center justify-center bg-white text-xs text-[#6B7280]">
      Loading...
    </div>
  )
}

function AuthenticatedTenantShell() {
  const { user, isAuthReady } = useAuth()
  if (!isAuthReady || !user) {
    return <Outlet />
  }
  return <PersistentAdminShell key={buildTenantScopeKey(user) || 'tenant'} />
}

function AuthenticatedSuperAdminShell() {
  const { superAdmin } = useSuperAdminAuth()
  return (
    <PersistentSuperAdminShell
      key={buildPlatformScopeKey(superAdmin) || 'platform'}
    />
  )
}

function CustomersRouteView() {
  const { user } = useAuth()
  return user?.role === 'Collector' ? <MyCustomersPage /> : <CustomersPage />
}

function NotificationsRouteView() {
  const { user } = useAuth()
  return user?.role === 'Customer' ? (
    <CustomerNotificationsPage />
  ) : (
    <NotificationsPage />
  )
}

function ManagerHomeRedirect() {
  const { user } = useAuth()
  return <Navigate to={getManagerDefaultRoute(user)} replace />
}

function SuperAdminRoutesView() {
  return (
    <SuperAdminAuthProvider>
      <Suspense fallback={<RouteScreenFallback />}>
        <Routes>
          <Route path="login" element={<SuperAdminLoginPage />} />
          <Route element={<SuperAdminProtectedRoute />}>
            <Route element={<AuthenticatedSuperAdminShell />}>
              <Route path="dashboard" element={<SuperAdminDashboardPage />} />
              <Route path="companies" element={<SuperAdminCompaniesPage />} />
              <Route
                path="deletion-requests"
                element={<SuperAdminDeletionRequestsPage />}
              />
              <Route
                path="closure-requests"
                element={<SuperAdminClosureRequestsPage />}
              />
              <Route path="settings" element={<SuperAdminSettingsPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/super-admin/login" replace />} />
        </Routes>
      </Suspense>
    </SuperAdminAuthProvider>
  )
}

function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <Routes>
        <Route path="/super-admin/*" element={<SuperAdminRoutesView />} />
        <Route
          path="*"
          element={
            <AuthProvider>
              <SettingsProvider>
                <Suspense fallback={<RouteScreenFallback />}>
                  <Routes>
          <Route path="/" element={<LoginPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/setup" element={<SetupPage />} />

          <Route element={<AuthenticatedTenantShell />}>
          {/* Admin-only routes (/dashboard/*) */}
          <Route element={<ProtectedRoute allowedRoles={['Admin']} />}>
            <Route path="/dashboard" element={<AdminDashboardPage />} />
            <Route
              path="/dashboard/master-data"
              element={<MasterDataPage />}
            />
            <Route path="/dashboard/settings" element={<SettingsPage />} />
            <Route
              path="/dashboard/accounts"
              element={<Navigate to="/dashboard/accounts/transactions" replace />}
            />
            <Route
              path="/dashboard/accounts/transactions"
              element={<AccountsPage sectionOverride="transactions" />}
            />
            <Route
              path="/dashboard/accounts/income"
              element={<AccountsPage sectionOverride="income" />}
            />
            <Route
              path="/dashboard/accounts/expenses"
              element={<AccountsPage sectionOverride="expenses" />}
            />
            <Route
              path="/dashboard/accounts/profit-loss"
              element={<AccountsPage sectionOverride="profit-loss" />}
            />
            <Route
              path="/dashboard/accounts/*"
              element={<Navigate to="/dashboard/accounts/transactions" replace />}
            />
            <Route path="/dashboard/staff" element={<StaffManagementPage />} />
            <Route path="/dashboard/support" element={<SupportRequestsPage />} />
            <Route
              path="/dashboard/reports/loans"
              element={<LoanReportPage />}
            />
            <Route
              path="/dashboard/reports/income"
              element={<IncomeReportPage />}
            />
            <Route
              path="/dashboard/reports/expenses"
              element={<ExpenseReportPage />}
            />
            <Route
              path="/dashboard/reports/profit-loss"
              element={<ProfitLossReportPage />}
            />
            <Route
              path="/dashboard/reports/collector-performance"
              element={<CollectorPerformanceReportPage />}
            />
          </Route>

          {/* Customer Portal (/dashboard/*) */}
          <Route element={<ProtectedRoute allowedRoles={['Customer']} />}>
            <Route
              path="/dashboard/my-dashboard"
              element={<CustomerDashboardPage />}
            />
            <Route
              path="/dashboard/my-profile"
              element={<CustomerProfilePage selfMode />}
            />
            <Route
              path="/dashboard/emi-schedule"
              element={<CustomerEmiSchedulePage />}
            />
            <Route
              path="/dashboard/payments"
              element={<CustomerPaymentsPage />}
            />
            <Route path="/dashboard/help" element={<CustomerHelpPage />} />
          </Route>

          {/* Shared Notifications view (Admin, Customer) */}
          <Route element={<ProtectedRoute allowedRoles={['Admin', 'Customer']} />}>
            <Route
              path="/dashboard/notifications"
              element={<NotificationsRouteView />}
            />
          </Route>

          {/* Shared Loans view (Admin, Collector, Customer) */}
          <Route
            element={
              <ProtectedRoute allowedRoles={['Admin', 'Collector', 'Customer']} />
            }
          >
            <Route path="/dashboard/loans" element={<LoansPage />} />
            <Route path="/dashboard/loans/:loanId" element={<LoanDetailsPage />} />
          </Route>

          {/* Collector Portal (/dashboard/*) */}
          <Route element={<ProtectedRoute allowedRoles={['Collector']} />}>
            <Route
              path="/dashboard/collector-dashboard"
              element={<CollectorDashboardPage />}
            />
            <Route
              path="/dashboard/collector-notifications"
              element={<CollectorNotificationsPage />}
            />
            <Route
              path="/dashboard/profile"
              element={<CollectorProfilePage />}
            />
          </Route>

          {/* Admin + Collector operational routes */}
          <Route element={<ProtectedRoute allowedRoles={['Admin', 'Collector']} />}>
            <Route path="/dashboard/customers" element={<CustomersRouteView />} />
            <Route path="/dashboard/my-customers" element={<MyCustomersPage />} />
            <Route
              path="/dashboard/customers/:customerId"
              element={<CustomerProfilePage />}
            />
            <Route path="/dashboard/collections" element={<CollectionsPage />} />
            <Route
              path="/dashboard/field-operations"
              element={<CollectorFieldOperationsPage />}
            />
            <Route path="/dashboard/reports" element={<ReportsHubPage />} />
            <Route
              path="/dashboard/reports/collections"
              element={<CollectionReportPage />}
            />
            <Route
              path="/dashboard/reports/pending-overdue"
              element={<PendingOverdueReportPage />}
            />
            <Route
              path="/dashboard/reports/customers"
              element={<CustomerReportPage />}
            />
          </Route>

          {/* Manager Portal (/manager/* — permission-gated) */}
          <Route element={<ProtectedRoute allowedRoles={['Manager']} />}>
            <Route path="/manager" element={<ManagerHomeRedirect />} />
            <Route
              path="/manager/notifications"
              element={<NotificationsPage />}
            />
            <Route
              path="/manager/profile"
              element={<ModulePlaceholderPage title="Manager Profile" />}
            />
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['Manager']}
                  requiredPermission="dashboard.view"
                />
              }
            >
              <Route
                path="/manager/dashboard"
                element={<ModulePlaceholderPage title="Manager Dashboard" />}
              />
            </Route>
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['Manager']}
                  requiredPermission="customers.view"
                />
              }
            >
              <Route path="/manager/customers" element={<CustomersPage />} />
              <Route path="/manager/support" element={<SupportRequestsPage />} />
              <Route
                path="/manager/customers/:customerId"
                element={<CustomerProfilePage />}
              />
            </Route>
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['Manager']}
                  requiredPermission="loans.view"
                />
              }
            >
              <Route path="/manager/loans" element={<LoansPage />} />
              <Route
                path="/manager/loans/:loanId"
                element={<LoanDetailsPage />}
              />
            </Route>
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['Manager']}
                  requiredPermission="collections.view"
                />
              }
            >
              <Route path="/manager/collections" element={<CollectionsPage />} />
              <Route
                path="/manager/field-operations"
                element={<CollectorFieldOperationsPage />}
              />
            </Route>
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['Manager']}
                  requiredPermission="accounts.view"
                />
              }
            >
              <Route
                path="/manager/accounts"
                element={
                  <Navigate to="/manager/accounts/transactions" replace />
                }
              />
              <Route
                path="/manager/accounts/transactions"
                element={<AccountsPage sectionOverride="transactions" />}
              />
              <Route
                path="/manager/accounts/income"
                element={<AccountsPage sectionOverride="income" />}
              />
              <Route
                path="/manager/accounts/expenses"
                element={<AccountsPage sectionOverride="expenses" />}
              />
              <Route
                path="/manager/accounts/profit-loss"
                element={<AccountsPage sectionOverride="profit-loss" />}
              />
              <Route
                path="/manager/accounts/*"
                element={
                  <Navigate to="/manager/accounts/transactions" replace />
                }
              />
            </Route>
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['Manager']}
                  requiredPermission="staff.view"
                />
              }
            >
              <Route path="/manager/staff" element={<StaffManagementPage />} />
            </Route>
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['Manager']}
                  requiredPermission="reports.view"
                />
              }
            >
              <Route path="/manager/reports" element={<ReportsHubPage />} />
              <Route
                path="/manager/reports/loans"
                element={<LoanReportPage />}
              />
              <Route
                path="/manager/reports/collections"
                element={<CollectionReportPage />}
              />
              <Route
                path="/manager/reports/pending-overdue"
                element={<PendingOverdueReportPage />}
              />
              <Route
                path="/manager/reports/income"
                element={<IncomeReportPage />}
              />
              <Route
                path="/manager/reports/expenses"
                element={<ExpenseReportPage />}
              />
              <Route
                path="/manager/reports/profit-loss"
                element={<ProfitLossReportPage />}
              />
              <Route
                path="/manager/reports/customers"
                element={<CustomerReportPage />}
              />
              <Route
                path="/manager/reports/collector-performance"
                element={<CollectorPerformanceReportPage />}
              />
            </Route>
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['Manager']}
                  requiredPermission="settings.view"
                />
              }
            >
              <Route path="/manager/settings" element={<SettingsPage />} />
            </Route>
          </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </SettingsProvider>
            </AuthProvider>
          }
        />
      </Routes>
    </BrowserRouter>
    </ThemeProvider>
  )
}

export default App
