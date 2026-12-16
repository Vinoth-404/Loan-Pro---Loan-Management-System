import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarCheck,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import { getReportsCatalog } from '../services/reportService'
import { rewritePortalPath } from '../utils/portalPaths'

const REPORT_ICON_MAP = {
  loans: Wallet,
  collections: CalendarCheck,
  'pending-overdue': AlertTriangle,
  income: TrendingUp,
  expenses: TrendingDown,
  'profit-loss': BarChart3,
  customers: Users,
}

export default function ReportsHubPage() {
  const { user } = useAuth()
  const [reports, setReports] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (!active) return null
        setIsLoading(true)
        setErrorMessage('')
        return getReportsCatalog(controller.signal)
      })
      .then((res) => {
        if (!active || !res) return
        setReports(
          (res.reports || []).filter(
            (rep) => rep.key !== 'collector-performance',
          ),
        )
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setErrorMessage(
            extractApiError(error, 'Unable to load available reports.'),
          )
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [reloadTick])

  return (
    <AdminLayout title="Reports">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Reports</h2>
        </div>

        {isLoading ? (
          <section className={APP_UI.sectionCard}>
            <AppLoadingState message="Loading reports..." />
          </section>
        ) : errorMessage ? (
          <section className={APP_UI.sectionCard}>
            <AppErrorState
              message={errorMessage}
              onRetry={() => setReloadTick((t) => t + 1)}
            />
          </section>
        ) : reports.length === 0 ? (
          <section className={APP_UI.sectionCard}>
            <AppEmptyState message="No reports available for your role." />
          </section>
        ) : (
          <div className="flex flex-wrap gap-5">
            {reports.map((rep) => {
              const Icon = REPORT_ICON_MAP[rep.key] || BarChart3
              return (
                <Link
                  key={rep.key}
                  to={rewritePortalPath(rep.path, user?.role)}
                  className="group flex min-h-[126px] flex-1 basis-full flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-5 transition-colors hover:border-[#111111] sm:basis-[calc(50%-12px)] lg:basis-[calc(25%-18px)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-[#111111] transition-colors group-hover:border-[#111111] group-hover:bg-[#111111] group-hover:text-white">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#111111]">
                      {rep.title}
                    </h3>
                    <ArrowRight
                      className="h-4 w-4 shrink-0 text-[#6B7280] transition-transform group-hover:translate-x-0.5 group-hover:text-[#111111]"
                      aria-hidden="true"
                    />
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </AdminLayout>
  )
}
