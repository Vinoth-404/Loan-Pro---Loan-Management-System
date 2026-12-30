import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  CalendarCheck,
  Clock,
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
  formatLoanDateTime as formatDateTime,
  INR_FORMATTER,
} from '../utils/loanFormat'

const COUNT_FORMATTER = new Intl.NumberFormat('en-IN')
const DASHBOARD_REFRESH_INTERVAL_MS = 30000
const FOCUS_REFRESH_COOLDOWN_MS = 2000

function OverviewCard({ label, value, icon: Icon, isLoading }) {
  return (
    <div className={APP_UI.metricCard}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
            {label}
          </p>
          <p className="mt-2.5 break-words text-xl font-semibold tracking-tight tabular-nums text-[#111111] sm:mt-3 sm:text-2xl">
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
  const location = useLocation()
  const { refreshCurrentUser } = useAuth()
  const [dashboardData, setDashboardData] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const mountedRef = useRef(true)
  const inFlightControllerRef = useRef(null)
  const lastFetchedAtRef = useRef(0)

  const loadDashboard = useCallback(
    async ({ background = false, force = false } = {}) => {
      if (inFlightControllerRef.current) {
        inFlightControllerRef.current.abort()
      }
      const controller = new AbortController()
      inFlightControllerRef.current = controller

      if (background) {
        setIsRefreshing(true)
      } else {
        setIsLoading(true)
      }

      try {
        const data = await getAdminDashboardOverview(controller.signal, {
          forceRefresh: force,
        })
        if (!mountedRef.current || controller.signal.aborted) return
        lastFetchedAtRef.current = Date.now()
        setDashboardData(data)
        setErrorMessage('')
      } catch (error) {
        if (
          mountedRef.current &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setErrorMessage(
            extractApiError(error, 'Failed to load dashboard overview.')
          )
        }
      } finally {
        if (inFlightControllerRef.current === controller) {
          inFlightControllerRef.current = null
        }
        if (mountedRef.current) {
          setIsLoading(false)
          setIsRefreshing(false)
        }
      }
    },
    []
  )

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(Boolean(dashboardData))
    try {
      await refreshCurrentUser?.({ force: true })
    } catch {
      // Proceed to refresh dashboard overview; API interceptor handles auth state.
    }
    await loadDashboard({ background: Boolean(dashboardData), force: true })
  }, [loadDashboard, dashboardData, refreshCurrentUser])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (inFlightControllerRef.current) {
        inFlightControllerRef.current.abort()
      }
    }
  }, [])

  // Fetch latest data on initial mount and whenever Manager navigates back to Dashboard
  useEffect(() => {
    let active = true
    const controller = new AbortController()

    getAdminDashboardOverview(controller.signal)
      .then((data) => {
        if (!active || controller.signal.aborted) return
        lastFetchedAtRef.current = Date.now()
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
            extractApiError(error, 'Failed to load dashboard overview.')
          )
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false)
          setIsRefreshing(false)
        }
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [location.key])

  // Refresh when browser tab becomes visible/focused, on loan status events, and every 30s in background
  useEffect(() => {
    const refreshIfStale = () => {
      if (document.visibilityState === 'hidden') return
      if (Date.now() - lastFetchedAtRef.current < FOCUS_REFRESH_COOLDOWN_MS) {
        return
      }
      loadDashboard({ background: true })
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshIfStale()
      }
    }

    const handleWindowFocus = () => {
      refreshIfStale()
    }

    const handleDashboardSyncEvent = () => {
      loadDashboard({ background: true, force: true })
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('focus', handleWindowFocus)
    window.addEventListener('lpm:dashboard-refresh', handleDashboardSyncEvent)

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadDashboard({ background: true })
      }
    }, DASHBOARD_REFRESH_INTERVAL_MS)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('focus', handleWindowFocus)
      window.removeEventListener('lpm:dashboard-refresh', handleDashboardSyncEvent)
      window.clearInterval(intervalId)
    }
  }, [loadDashboard])

  const summary = dashboardData?.summary || {
    totalCustomers: 0,
    activeLoans: 0,
    totalOutstanding: 0,
    todaysCollection: 0,
  }
  const recentActivity = dashboardData?.recentActivity || []
  const company = dashboardData?.company

  return (
    <AdminLayout title="Dashboard" companyName={company?.name}>
      <div className={APP_UI.pageContainer}>
        {/* Top Action / Context Bar */}
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>
            {company?.name
              ? `${company.name}${company.branchName ? ` — ${company.branchName}` : ''}`
              : 'Overview'}
          </h2>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isLoading || isRefreshing}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-4 w-4 ${isLoading || isRefreshing ? 'animate-spin' : ''}`}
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

        {/* Recent Activity (Full Width) */}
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

          <div className="md:hidden">
            {isLoading && !dashboardData ? (
              <AppLoadingState message="Loading recent activity..." />
            ) : recentActivity.length === 0 ? (
              <AppEmptyState icon={Clock} message="No recent activity" />
            ) : (
              <div className="divide-y divide-[#E5E7EB]">
                {recentActivity.map((item) => (
                  <div key={item.id} className="flex flex-col gap-2 p-4 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-[#111111]">
                        {item.activity}
                      </span>
                      <span className="inline-flex shrink-0 items-center rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 text-[11px] font-medium text-[#111111]">
                        {item.role}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[#4B5563]">
                      <span>
                        {item.actorName}{' '}
                        <span className="text-[#6B7280]">
                          (@{item.actorUsername})
                        </span>
                      </span>
                      <span className="tabular-nums text-[#6B7280]">
                        {formatDateTime(item.timestamp)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="hidden w-full overflow-x-auto md:block">
            <table className="w-full min-w-[680px] table-fixed border-collapse text-left">
              <colgroup>
                <col className="w-[24%]" />
                <col className="w-[34%]" />
                <col className="w-[18%]" />
                <col className="w-[24%]" />
              </colgroup>
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th scope="col" className="whitespace-nowrap px-5 py-3 text-left font-medium">
                    Activity
                  </th>
                  <th scope="col" className="whitespace-nowrap px-5 py-3 text-left font-medium">
                    User
                  </th>
                  <th scope="col" className="whitespace-nowrap px-5 py-3 text-left font-medium">
                    Role
                  </th>
                  <th scope="col" className="whitespace-nowrap px-5 py-3 text-right font-medium">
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
                      <td className="px-5 py-3.5 align-middle font-medium text-[#111111]">
                        {item.activity}
                      </td>
                      <td className="px-5 py-3.5 align-middle text-xs text-[#111111]">
                        <div className="font-medium leading-snug">
                          {item.actorName}
                        </div>
                        <div className="text-[#6B7280] leading-snug">
                          @{item.actorUsername}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 align-middle">
                        <span className="inline-flex items-center rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-0.5 text-xs font-medium text-[#111111]">
                          {item.role}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right align-middle tabular-nums text-[#4B5563]">
                        {formatDateTime(item.timestamp)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AdminLayout>
  )
}
