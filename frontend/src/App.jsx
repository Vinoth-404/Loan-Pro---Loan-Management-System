import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import ProtectedRoute from './components/auth/ProtectedRoute'
import { AuthProvider } from './context/AuthContext'
import { SettingsProvider } from './context/SettingsContext'
import { useAuth } from './hooks/useAuth'
import AdminDashboardPage from './pages/AdminDashboardPage'
import AccountsPage from './pages/AccountsPage'
import CollectionsPage from './pages/CollectionsPage'
import CustomerProfilePage from './pages/CustomerProfilePage'
import CustomersPage from './pages/CustomersPage'
import ForgotPasswordPage from './pages/ForgotPasswordPage'
import LoanDetailsPage from './pages/LoanDetailsPage'
import LoansPage from './pages/LoansPage'
import LoginPage from './pages/LoginPage'
import MasterDataPage from './pages/MasterDataPage'
import MyCustomersPage from './pages/MyCustomersPage'
import RegisterPage from './pages/RegisterPage'
import SettingsPage from './pages/SettingsPage'
import SetupPage from './pages/SetupPage'
import StaffManagementPage from './pages/StaffManagementPage'
import ReportsHubPage from './pages/ReportsHubPage'
import CollectionReportPage from './pages/reports/CollectionReportPage'
import CollectorPerformanceReportPage from './pages/reports/CollectorPerformanceReportPage'
import CustomerReportPage from './pages/reports/CustomerReportPage'
import ExpenseReportPage from './pages/reports/ExpenseReportPage'
import IncomeReportPage from './pages/reports/IncomeReportPage'
import LoanReportPage from './pages/reports/LoanReportPage'
import PendingOverdueReportPage from './pages/reports/PendingOverdueReportPage'
import ProfitLossReportPage from './pages/reports/ProfitLossReportPage'

function CustomersRouteView() {
  const { user } = useAuth()
  return user?.role === 'Collector' ? <MyCustomersPage /> : <CustomersPage />
}

function App() {
  return (
    <AuthProvider>
      <SettingsProvider>
        <BrowserRouter>
          <Routes>
          <Route path="/" element={<LoginPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/setup" element={<SetupPage />} />

          <Route element={<ProtectedRoute allowedRoles={['Admin']} />}>
            <Route path="/dashboard" element={<AdminDashboardPage />} />
            <Route
              path="/dashboard/master-data"
              element={<MasterDataPage />}
            />
            <Route path="/dashboard/settings" element={<SettingsPage />} />
          </Route>

          <Route element={<ProtectedRoute />}>
            <Route path="/dashboard/customers" element={<CustomersRouteView />} />
            <Route path="/dashboard/my-customers" element={<MyCustomersPage />} />
            <Route
              path="/dashboard/customers/:customerId"
              element={<CustomerProfilePage />}
            />
            <Route path="/dashboard/loans" element={<LoansPage />} />
            <Route path="/dashboard/loans/:loanId" element={<LoanDetailsPage />} />
            <Route path="/dashboard/collections" element={<CollectionsPage />} />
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
              path="/dashboard/accounts/cash-bank"
              element={<AccountsPage sectionOverride="cash-bank" />}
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
            <Route path="/dashboard/reports" element={<ReportsHubPage />} />
            <Route
              path="/dashboard/reports/loans"
              element={<LoanReportPage />}
            />
            <Route
              path="/dashboard/reports/collections"
              element={<CollectionReportPage />}
            />
            <Route
              path="/dashboard/reports/pending-overdue"
              element={<PendingOverdueReportPage />}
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
              path="/dashboard/reports/customers"
              element={<CustomerReportPage />}
            />
            <Route
              path="/dashboard/reports/collector-performance"
              element={<CollectorPerformanceReportPage />}
            />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </SettingsProvider>
    </AuthProvider>
  )
}

export default App
