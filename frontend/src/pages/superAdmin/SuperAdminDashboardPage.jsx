import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Building2,
  CalendarPlus,
  CheckCircle2,
  PauseCircle,
  RefreshCw,
} from 'lucide-react'
import SuperAdminLayout from '../../components/superAdmin/SuperAdminLayout'
import CompanyStatusBadge from '../../components/superAdmin/CompanyStatusBadge'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../../components/ui/DataStates'
import { APP_UI } from '../../components/ui/layoutTokens'
import { extractSuperAdminApiError } from '../../services/superAdminApi'
import { fetchSuperAdminDashboard } from '../../services/superAdminService'

function formatDate(value) {
  if (!value) return '-'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export default function SuperAdminDashboardPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadDashboard = useCallback(async (signal, forceRefresh = false) => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchSuperAdminDashboard(signal, { forceRefresh })
      setData(res)
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
      setError(
        extractSuperAdminApiError(
          err,
          'Unable to load platform dashboard overview.'
        )
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadDashboard(controller.signal))
    return () => controller.abort()
  }, [loadDashboard])

  const summary = data?.summary || {}
  const reportingPeriod = data?.reportingPeriod || {}
  const recentCompanies = data?.recentCompanies || []

  const periodHint =
    reportingPeriod.periodStart && reportingPeriod.periodEnd
      ? `${reportingPeriod.label || 'Current Month'} (${reportingPeriod.periodStart} to ${reportingPeriod.periodEnd})`
      : reportingPeriod.label || 'Current Month'

  return (
    <SuperAdminLayout title="Platform Dashboard">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <div>
            <p className="text-xs text-[#6B7280]">
              Registered companies overview across Loan Pro
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadDashboard(undefined, true)}
            disabled={loading}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        {loading && !data ? (
          <AppLoadingState message="Loading platform metrics..." />
        ) : error && !data ? (
          <AppErrorState message={error} onRetry={() => loadDashboard()} />
        ) : (
          <>
            <div className={APP_UI.kpiGrid4}>
              <article className={APP_UI.metricCard}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#6B7280]">
                    Total Companies
                  </p>
                  <Building2
                    className="h-4 w-4 text-[#6B7280]"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-2.5 text-xl font-semibold tabular-nums text-[#111111] sm:mt-3 sm:text-2xl">
                  {summary.totalCompanies ?? 0}
                </p>
              </article>

              <article className={APP_UI.metricCard}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#6B7280]">
                    Active Companies
                  </p>
                  <CheckCircle2
                    className="h-4 w-4 text-[#6B7280]"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-2.5 text-xl font-semibold tabular-nums text-[#111111] sm:mt-3 sm:text-2xl">
                  {summary.activeCompanies ?? 0}
                </p>
              </article>

              <article className={APP_UI.metricCard}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#6B7280]">
                    Suspended Companies
                  </p>
                  <PauseCircle
                    className="h-4 w-4 text-[#6B7280]"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-2.5 text-xl font-semibold tabular-nums text-[#111111] sm:mt-3 sm:text-2xl">
                  {summary.suspendedCompanies ?? 0}
                </p>
              </article>

              <article className={APP_UI.metricCard}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#6B7280]">
                    New Registrations
                  </p>
                  <CalendarPlus
                    className="h-4 w-4 text-[#6B7280]"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <p className="mt-2.5 text-xl font-semibold tabular-nums text-[#111111] sm:mt-3 sm:text-2xl">
                    {summary.newRegistrations ?? 0}
                  </p>
                  <p className="mt-1 text-[11px] text-[#6B7280]">{periodHint}</p>
                </div>
              </article>
            </div>

            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <h2 className="text-sm font-semibold text-[#111111]">
                  Recent Company Registrations
                </h2>
                <Link
                  to="/super-admin/companies"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] hover:underline"
                >
                  View all companies
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {recentCompanies.length === 0 ? (
                <AppEmptyState
                  icon={Building2}
                  message="No registered companies found."
                />
              ) : (
                <>
                  <div className={APP_UI.mobileCardList}>
                    {recentCompanies.map((company) => (
                      <div key={company.id} className={APP_UI.mobileCardItem}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="break-words text-sm font-semibold text-[#111111]">
                              {company.companyName}
                            </p>
                            <p className="mt-0.5 text-xs text-[#6B7280]">
                              {company.primaryAdmin?.fullName || '-'}
                            </p>
                          </div>
                          <CompanyStatusBadge status={company.status} />
                        </div>
                        <dl className="grid grid-cols-1 gap-2 text-xs min-[420px]:grid-cols-2">
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">Mobile</dt>
                            <dd className="mt-0.5 font-mono text-[#111111]">
                              {company.primaryAdmin?.mobileNumber ||
                                company.mobileNumber ||
                                '-'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">
                              Registered On
                            </dt>
                            <dd className="mt-0.5 text-[#111111]">
                              {formatDate(company.createdAt)}
                            </dd>
                          </div>
                        </dl>
                      </div>
                    ))}
                  </div>

                  <div className="hidden overflow-x-auto md:block">
                    <table className={APP_UI.table}>
                      <thead>
                        <tr className={APP_UI.tableHeadRow}>
                          <th className={APP_UI.tableHeadCell}>Company Name</th>
                          <th className={APP_UI.tableHeadCell}>
                            Registered Admin
                          </th>
                          <th className={APP_UI.tableHeadCell}>Mobile</th>
                          <th className={APP_UI.tableHeadCell}>Registered On</th>
                          <th className={APP_UI.tableHeadCell}>Status</th>
                        </tr>
                      </thead>
                      <tbody className={APP_UI.tableBody}>
                        {recentCompanies.map((company) => (
                          <tr key={company.id} className={APP_UI.tableBodyRow}>
                            <td className={APP_UI.tableCellStrong}>
                              {company.companyName}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {company.primaryAdmin?.fullName || '-'}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {company.primaryAdmin?.mobileNumber ||
                                company.mobileNumber ||
                                '-'}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {formatDate(company.createdAt)}
                            </td>
                            <td className="px-4 py-3">
                              <CompanyStatusBadge status={company.status} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          </>
        )}
      </div>
    </SuperAdminLayout>
  )
}
