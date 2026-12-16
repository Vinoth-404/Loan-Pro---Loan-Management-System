import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  CalendarCheck,
  Clock,
  Inbox,
  IndianRupee,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import { AppEmptyState, AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import { getAdminDashboardOverview } from '../services/dashboardService'
import {
  formatLoanDate as formatDateOnly,
  formatLoanDateTime as formatDateTime,
  INR_FORMATTER,
} from '../utils/loanFormat'
import { hasModuleAccess } from '../utils/portalPaths'

const COUNT_FORMATTER = new Intl.NumberFormat('en-IN')

const QUICK_MODULES = [
  { key: 'customers', label: 'Customers', to: '/manager/customers' },
  { key: 'loans', label: 'Loans', to: '/manager/loans' },
  { key: 'collections', label: 'Collections', to: '/manager/collections' },
  { key: 'accounts', label: 'Accounts', to: '/manager/accounts/transactions' },
  { key: 'reports', label: 'Reports', to: '/manager/reports' },
]

function OverviewCard({ label, value, icon: Icon, isLoading }) {
  return (
    <div className={APP_UI.metricCard}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
            {label}
          </p>
          <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {isLoading ? '—' : value}
          </p>
        </div>
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-[#111111]"
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  )
}

export default function ManagerDashboardPage() {
  const { user, refreshCurrentUser } = useAuth()
  const [dashboardData, setDashboardData] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')

  const handleRefresh = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage('')
    try {
      await refreshCurrentUser?.({ force: true })
      const data = await getAdminDashboardOverview()
      setDashboardData(data)
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Failed to load dashboard overview.'),
      )
    } finally {
      setIsLoading(false)
    }
  }, [refreshCurrentUser])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    getAdminDashboardOverview(controller.signal)
      .then((data) => {
        if (!active) return
        setDashboardData(data)
        setErrorMessage('')
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setErrorMessage(
            extractApiError(error, 'Failed to load dashboard overview.'),
          )
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false)
        }
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [])

  const summary = dashboardData?.summary || {
    totalCustomers: 0,
    activeLoans: 0,
    totalOutstanding: 0,
    todaysCollection: 0,
  }
  const recentActivity = dashboardData?.recentActivity || []
  const upcomingCollections = dashboardData?.upcomingCollections || []
  const company = dashboardData?.company
  const permittedShortcuts = QUICK_MODULES.filter((mod) =>
    hasModuleAccess(user, mod.key),
  )

  return (
    <AdminLayout title="Dashboard" companyName={company?.name}>
      <div className={APP_UI.pageContainer}>
        {/* Top Context & Action Bar */}
        <div className={APP_UI.pageHeaderBar}>
          <div>
            <h2 className={APP_UI.pageTitle}>
              {company?.name
                ? `${company.name}${company.branchName ? ` — ${company.branchName}` : ''}`
                : 'Manager Overview'}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isLoading}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        {errorMessage ? (
          <StatusBanner
            tone="error"
            title="Unable to load dashboard data"
            message={errorMessage}
          />
        ) : null}

        {/* Overview KPI Cards */}
        <section aria-label="Key metrics">
          <div className={APP_UI.kpiGrid4}>
            <OverviewCard
              label="Total Customers"
              value={COUNT_FORMATTER.format(summary.totalCustomers)}
              icon={Users}
              isLoading={isLoading && !dashboardData}
            />
            <OverviewCard
              label="Active Loans"
              value={COUNT_FORMATTER.format(summary.activeLoans)}
              icon={Wallet}
              isLoading={isLoading && !dashboardData}
            />
            <OverviewCard
              label="Total Outstanding"
              value={INR_FORMATTER.format(summary.totalOutstanding)}
              icon={IndianRupee}
              isLoading={isLoading && !dashboardData}
            />
            <OverviewCard
              label="Today's Collection"
              value={INR_FORMATTER.format(summary.todaysCollection)}
              icon={CalendarCheck}
              isLoading={isLoading && !dashboardData}
            />
          </div>
        </section>

        {/* Permitted Workspace Shortcuts */}
        {permittedShortcuts.length > 0 ? (
          <section
            aria-label="Quick module navigation"
            className="flex flex-wrap gap-2.5"
          >
            {permittedShortcuts.map((item) => (
              <Link key={item.key} to={item.to} className={APP_UI.btnSecondary}>
                <span>Open {item.label}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ))}
          </section>
        ) : null}

        {/* Recent Activity & Upcoming Collections */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {/* Recent Activity */}
          <section
            aria-labelledby="mgr-recent-activity-heading"
            className={APP_UI.sectionCard}
          >
            <div className={APP_UI.sectionCardHeader}>
              <h2
                id="mgr-recent-activity-heading"
                className="text-sm font-semibold text-[#111111]"
              >
                Recent Activity
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className={APP_UI.table}>
                <thead>
                  <tr className={APP_UI.tableHeadRow}>
                    <th scope="col" className={APP_UI.tableHeadCell}>
                      Activity
                    </th>
                    <th scope="col" className={APP_UI.tableHeadCell}>
                      User
                    </th>
                    <th scope="col" className={APP_UI.tableHeadCell}>
                      Role
                    </th>
                    <th scope="col" className={APP_UI.tableHeadCell}>
                      Timestamp
                    </th>
                  </tr>
                </thead>
                <tbody className={APP_UI.tableBody}>
                  {isLoading && !dashboardData ? (
                    <tr>
                      <td colSpan={4} className="p-0">
                        <AppLoadingState message="Loading recent activity..." />
                      </td>
                    </tr>
                  ) : recentActivity.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-0">
                        <AppEmptyState icon={Clock} message="No recent activity" />
                      </td>
                    </tr>
                  ) : (
                    recentActivity.map((item) => (
                      <tr key={item.id} className={APP_UI.tableBodyRow}>
                        <td className={APP_UI.tableCellStrong}>
                          {item.activity}
                        </td>
                        <td className="px-4 py-3 text-xs text-[#111111]">
                          <div className="truncate font-medium">
                            {item.actorName}
                          </div>
                          <div className="truncate text-[#6B7280]">
                            @{item.actorUsername}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex max-w-full truncate rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 text-[11px] font-medium text-[#111111]">
                            {item.role}
                          </span>
                        </td>
                        <td className={APP_UI.tableCell}>
                          {formatDateTime(item.timestamp)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Upcoming Collections */}
          <section
            aria-labelledby="mgr-upcoming-collections-heading"
            className={APP_UI.sectionCard}
          >
            <div className={APP_UI.sectionCardHeader}>
              <h2
                id="mgr-upcoming-collections-heading"
                className="text-sm font-semibold text-[#111111]"
              >
                Upcoming Collections
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className={APP_UI.table}>
                <thead>
                  <tr className={APP_UI.tableHeadRow}>
                    <th scope="col" className={APP_UI.tableHeadCell}>
                      Customer
                    </th>
                    <th scope="col" className={APP_UI.tableHeadCell}>
                      Loan Ref
                    </th>
                    <th scope="col" className={APP_UI.tableHeadCell}>
                      Due Date
                    </th>
                    <th scope="col" className={APP_UI.tableHeadCellRight}>
                      Amount Due
                    </th>
                    <th scope="col" className={APP_UI.tableHeadCell}>
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className={APP_UI.tableBody}>
                  {isLoading && !dashboardData ? (
                    <tr>
                      <td colSpan={5} className="p-0">
                        <AppLoadingState message="Loading upcoming collections..." />
                      </td>
                    </tr>
                  ) : upcomingCollections.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-0">
                        <AppEmptyState
                          icon={Inbox}
                          message="No upcoming collections"
                        />
                      </td>
                    </tr>
                  ) : (
                    upcomingCollections.map((item) => (
                      <tr key={item.id} className={APP_UI.tableBodyRow}>
                        <td className={APP_UI.tableCellStrong}>
                          {item.customerName}
                        </td>
                        <td className="truncate px-4 py-3 font-mono text-xs text-[#4B5563]">
                          {item.loanReference}
                        </td>
                        <td className={APP_UI.tableCell}>
                          {formatDateOnly(item.dueDate)}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {INR_FORMATTER.format(item.amountDue)}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex max-w-full truncate rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 text-[11px] font-medium text-[#111111]">
                            {item.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </AdminLayout>
  )
}
