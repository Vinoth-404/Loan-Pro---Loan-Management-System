import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Bell, RefreshCw } from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import { fetchCollectorAssignmentNotifications } from '../services/collectorPortalService'
import {
  annotateSeenAssignmentNotifications,
  deriveCollectorNotifications,
} from '../utils/collectorPortalData'
import { formatLoanDate, INR_FORMATTER } from '../utils/loanFormat'

const SEEN_STORAGE_PREFIX = 'loanpro_collector_seen_assignments_v1_'

function readSeenAssignmentIds(userId) {
  if (!userId) return []
  try {
    const raw = window.localStorage.getItem(`${SEEN_STORAGE_PREFIX}${userId}`)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeSeenAssignmentIds(userId, ids) {
  if (!userId) return
  try {
    window.localStorage.setItem(
      `${SEEN_STORAGE_PREFIX}${userId}`,
      JSON.stringify(ids),
    )
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export default function CollectorNotificationsPage() {
  const { user } = useAuth()
  const collectorUserId = user?.id || null
  const [notifications, setNotifications] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  const refresh = useCallback(() => {
    setErrorMessage('')
    setRefreshTick((t) => t + 1)
  }, [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (active) setIsLoading(true)
        return fetchCollectorAssignmentNotifications(
          collectorUserId,
          controller.signal,
        )
      })
      .then((data) => {
        if (!active) return
        const derived = deriveCollectorNotifications({
          collectorUserId,
          customerProfiles: data?.customerProfiles || [],
          loanDetailsList: data?.loanDetailsList || [],
        })
        const { items, nextSeenIds } = annotateSeenAssignmentNotifications(
          derived,
          readSeenAssignmentIds(collectorUserId),
        )
        writeSeenAssignmentIds(collectorUserId, nextSeenIds)
        setNotifications(items)
        setErrorMessage('')
      })
      .catch((error) => {
        if (
          active &&
          error?.name !== 'CanceledError' &&
          error?.name !== 'AbortError'
        ) {
          setErrorMessage(
            extractApiError(
              error,
              'Unable to load assignment notifications.',
            ),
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
  }, [collectorUserId, refreshTick])

  const hasLoaded = Array.isArray(notifications)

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

        <section className={APP_UI.sectionCard}>
          {isLoading && !hasLoaded ? (
            <AppLoadingState message="Loading assignment notifications..." />
          ) : errorMessage && !hasLoaded ? (
            <AppErrorState message={errorMessage} onRetry={refresh} />
          ) : !hasLoaded || notifications.length === 0 ? (
            <AppEmptyState
              icon={Bell}
              message="No Admin assignment notifications found."
            />
          ) : (
            <ul className="divide-y divide-[#E5E7EB]">
              {notifications.map((item) => {
                const formattedDate = formatLoanDate(item.assignedAt)
                const isLoan = item.type === 'loan_assigned'
                return (
                  <li
                    key={item.id}
                    className="flex flex-col justify-between gap-3 p-5 hover:bg-[#FAFAFA] sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-full border border-[#111111] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
                          {item.typeLabel}
                        </span>
                        {item.isNew ? (
                          <span className="inline-flex items-center rounded-full bg-[#111111] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                            New
                          </span>
                        ) : null}
                        <span className="text-xs text-[#6B7280]">
                          {formattedDate}
                        </span>
                      </div>

                      <h3 className="mt-2 text-sm font-semibold text-[#111111]">
                        {item.customerName}
                      </h3>

                      <p className="mt-1 text-xs leading-relaxed text-[#4B5563]">
                        {isLoan ? (
                          <>
                            Loan ID: <span className="font-medium text-[#111111]">{item.loanCode}</span>
                            {' · '}
                            Loan Amount: <span className="font-medium text-[#111111]">{INR_FORMATTER.format(item.loanAmount)}</span>
                            {' · '}
                            Assigned on {formattedDate}
                          </>
                        ) : (
                          <>
                            Customer ID: <span className="font-medium text-[#111111]">{item.customerCode}</span>
                            {' · '}
                            Assigned on {formattedDate}
                          </>
                        )}
                      </p>
                    </div>

                    <Link to={item.link} className={APP_UI.rowBtn}>
                      <span>{item.linkLabel}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </AdminLayout>
  )
}
