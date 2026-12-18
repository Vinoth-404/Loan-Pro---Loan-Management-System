import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Bell, RefreshCw } from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import { useCustomerPortalBundle } from '../hooks/useCustomerPortalBundle'
import {
  deriveCustomerNotifications,
  getLocalTodayYmd,
} from '../utils/customerPortalData'
import { formatLoanDate, INR_FORMATTER } from '../utils/loanFormat'

const NOTIFICATION_FILTERS = [
  { key: 'all', label: 'All Alerts' },
  { key: 'due', label: 'Due & Overdue' },
  { key: 'payment', label: 'Payments & Receipts' },
  { key: 'loan', label: 'Loan Updates' },
]

export default function CustomerNotificationsPage() {
  const { bundle, isLoading, errorMessage, refresh } = useCustomerPortalBundle(
    'Unable to load your account notifications.',
  )
  const [categoryFilter, setCategoryFilter] = useState('all')
  const todayYmd = getLocalTodayYmd()

  const notifications = useMemo(() => {
    if (!bundle) return []
    const all = deriveCustomerNotifications({
      loans: bundle.loans,
      loanDetailsList: bundle.loanDetailsList,
      payments: bundle.payments,
      todayYmd,
      formatAmount: (v) => INR_FORMATTER.format(v),
    })
    if (categoryFilter === 'all') return all
    return all.filter((n) => n.category === categoryFilter)
  }, [bundle, categoryFilter, todayYmd])

  return (
    <AdminLayout title="Notifications">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Notifications</h2>
          <button
            type="button"
            onClick={refresh}
            disabled={isLoading}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        <div className={APP_UI.tabList}>
          {NOTIFICATION_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setCategoryFilter(f.key)}
              className={
                categoryFilter === f.key
                  ? APP_UI.tabBtnActive
                  : APP_UI.tabBtnInactive
              }
            >
              {f.label}
            </button>
          ))}
        </div>

        <section className={APP_UI.sectionCard}>
          {isLoading && !bundle ? (
            <AppLoadingState message="Loading account alerts..." />
          ) : errorMessage && !bundle ? (
            <AppErrorState message={errorMessage} onRetry={refresh} />
          ) : notifications.length === 0 ? (
            <AppEmptyState
              icon={Bell}
              message="No notifications available for this category."
            />
          ) : (
            <ul className="divide-y divide-[#E5E7EB]">
              {notifications.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col justify-between gap-3 p-5 hover:bg-[#FAFAFA] sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-full border border-[#111111] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
                        {item.categoryLabel}
                      </span>
                      <span className="text-xs text-[#6B7280]">
                        {item.date ? formatLoanDate(item.date) : '—'}
                      </span>
                    </div>
                    <h3 className="mt-2 text-sm font-semibold text-[#111111]">
                      {item.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#4B5563]">
                      {item.message}
                    </p>
                  </div>

                  {item.link ? (
                    <Link to={item.link} className={APP_UI.rowBtn}>
                      <span>{item.linkLabel || 'Open'}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AdminLayout>
  )
}
