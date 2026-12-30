import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { extractApiError } from '../../services/api'
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  subscribeNotificationChanges,
} from '../../services/notificationService'
import {
  formatLoanDate,
  formatLoanDateTime,
  INR_FORMATTER,
} from '../../utils/loanFormat'
import { resolveNotificationNavigation } from '../../utils/notificationNavigation'
import AdminLayout from '../dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
} from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import StatusBanner from '../ui/StatusBanner'

const FILTER_TABS = [
  { key: 'all', label: 'All', countKey: 'totalCount' },
  { key: 'due_today', label: 'Pending Due Today', countKey: 'pendingDueTodayCount' },
  { key: 'overdue', label: 'Pending Overdue', countKey: 'pendingOverdueCount' },
  { key: 'read', label: 'Read Notifications', countKey: 'readCount' },
  { key: 'resolved', label: 'Resolved Notifications', countKey: 'resolvedCount' },
]

function NotificationListSkeleton() {
  return (
    <div className="divide-y divide-[#E5E7EB]">
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className="flex flex-col gap-2 p-5 animate-pulse">
          <div className="flex items-center gap-2">
            <div className="h-5 w-20 rounded-full bg-[#E5E7EB]" />
            <div className="h-4 w-28 rounded bg-[#F3F4F6]" />
          </div>
          <div className="h-4 w-56 rounded bg-[#E5E7EB]" />
          <div className="h-3.5 w-72 rounded bg-[#F3F4F6]" />
        </div>
      ))}
    </div>
  )
}

const CUSTOMER_FILTER_TABS = [
  { key: 'all', label: 'All' },
  { key: 'due_today', label: 'Due Today' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'payment', label: 'Payments' },
  { key: 'loan', label: 'Loan Updates' },
  { key: 'support', label: 'Support' },
  { key: 'unread', label: 'Unread' },
]

function getTypePill(item) {
  if (item.notificationType === 'OVERDUE') {
    return {
      label: 'Overdue',
      cls: 'bg-[#111111] text-white',
    }
  }
  if (item.notificationType === 'PAYMENT_CONFIRMATION') {
    return {
      label: 'Payment Confirmed',
      cls: 'bg-[#111111] text-white',
    }
  }
  if (item.notificationType === 'LOAN_STATUS_UPDATE') {
    return {
      label: 'Loan Update',
      cls: 'border border-[#111111] bg-white text-[#111111]',
    }
  }
  if (item.notificationType === 'SUPPORT_UPDATE') {
    return {
      label: 'Support Update',
      cls: 'border border-[#E5E7EB] bg-[#FAFAFA] text-[#111111]',
    }
  }
  return {
    label: 'Due Today',
    cls: 'border border-[#111111] bg-white text-[#111111]',
  }
}

export default function EmiNotificationsPanel() {
  const { user } = useAuth()
  const navigate = useNavigate()

  const [activeFilter, setActiveFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [items, setItems] = useState([])
  const [summary, setSummary] = useState({
    totalCount: 0,
    unreadCount: 0,
    pendingDueTodayCount: 0,
    pendingOverdueCount: 0,
    readCount: 0,
    resolvedCount: 0,
  })
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  })
  const [hasLoaded, setHasLoaded] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isMutating, setIsMutating] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [banner, setBanner] = useState(null)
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
        return getNotifications(
          { filter: activeFilter, page, limit: 15 },
          controller.signal,
          { forceRefresh: refreshTick > 0 },
        )
      })
      .then((data) => {
        if (!active) return
        setItems(Array.isArray(data?.items) ? data.items : [])
        if (data?.pagination) setPagination(data.pagination)
        if (data?.summary) setSummary(data.summary)
        setHasLoaded(true)
        setErrorMessage('')
      })
      .catch((err) => {
        if (
          active &&
          err?.name !== 'CanceledError' &&
          err?.name !== 'AbortError'
        ) {
          setErrorMessage(
            extractApiError(err, 'Unable to load notifications.'),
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
  }, [activeFilter, page, refreshTick])

  useEffect(() => {
    const unsubscribe = subscribeNotificationChanges(() => {
      setRefreshTick((t) => t + 1)
    })
    return unsubscribe
  }, [])

  const handleMarkOneRead = async (item) => {
    if (isMutating || item.isRead) return
    setIsMutating(true)
    setBanner(null)
    try {
      const res = await markNotificationRead(item.id)
      if (res?.summary) setSummary(res.summary)
      refresh()
    } catch (err) {
      setBanner({
        tone: 'error',
        title: 'Action Failed',
        message: extractApiError(err, 'Unable to mark notification as read.'),
      })
    } finally {
      setIsMutating(false)
    }
  }

  const handleMarkAllRead = async () => {
    if (isMutating || summary.unreadCount === 0) return
    setIsMutating(true)
    setBanner(null)
    try {
      const res = await markAllNotificationsRead()
      if (res?.summary) setSummary(res.summary)
      refresh()
    } catch (err) {
      setBanner({
        tone: 'error',
        title: 'Action Failed',
        message: extractApiError(err, 'Unable to mark all notifications read.'),
      })
    } finally {
      setIsMutating(false)
    }
  }

  const handleOpenDestination = async (item) => {
    setBanner(null)
    if (!item.isRead) {
      try {
        await markNotificationRead(item.id)
      } catch {
        // Proceed cleanly to validated destination
      }
    }

    const target = resolveNotificationNavigation(item, user)
    if (!target.allowed || !target.to) {
      setBanner({
        tone: 'error',
        title: 'Access Restricted',
        message: target.reason || 'You do not have permission to open this record.',
      })
      return
    }
    navigate(target.to)
  }

  const isCustomer = user?.role === 'Customer'
  const filterTabs = isCustomer
    ? CUSTOMER_FILTER_TABS
    : FILTER_TABS

  return (
    <AdminLayout title="Notifications">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <div className="flex items-center gap-2.5">
            <h2 className={APP_UI.pageTitle}>Notifications</h2>
            {summary.unreadCount > 0 ? (
              <span className="inline-flex items-center rounded-full bg-[#111111] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-white">
                {summary.unreadCount} unread
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={isMutating || summary.unreadCount === 0}
              className={APP_UI.btnSecondary}
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Mark All as Read
            </button>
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
        </div>

        {banner ? (
          <StatusBanner
            tone={banner.tone}
            title={banner.title}
            message={banner.message}
          />
        ) : null}

        <div className={APP_UI.tabList} role="tablist" aria-label="Notification filters">
          {filterTabs.map((tab) => {
            const count = tab.countKey ? Number(summary?.[tab.countKey] || 0) : null
            const isSelected = activeFilter === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setActiveFilter(tab.key)
                  setPage(1)
                }}
                className={
                  isSelected ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive
                }
              >
                <span>{tab.label}</span>
                {count !== null ? (
                  <span
                    className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-[#F3F4F6] text-[#4B5563]'
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>

        <section className={APP_UI.sectionCard}>
          {isLoading && !hasLoaded ? (
            <NotificationListSkeleton />
          ) : errorMessage && !hasLoaded ? (
            <AppErrorState message={errorMessage} onRetry={refresh} />
          ) : items.length === 0 ? (
            <AppEmptyState
              icon={Bell}
              message="No notifications found for this filter."
            />
          ) : (
            <ul className="divide-y divide-[#E5E7EB]">
              {items.map((item) => {
                const typePill = getTypePill(item)
                const isUnreadActive = !item.isRead && item.status === 'ACTIVE'
                return (
                  <li
                    key={item.id}
                    className={`flex flex-col justify-between gap-4 p-5 transition-colors hover:bg-[#FAFAFA] sm:flex-row sm:items-center ${
                      isUnreadActive ? 'bg-[#FAFAFA]' : 'bg-white'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isUnreadActive ? (
                          <span
                            aria-label="Unread"
                            className="h-2 w-2 rounded-full bg-[#111111]"
                          />
                        ) : null}
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${typePill.cls}`}
                        >
                          {typePill.label}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            item.status === 'RESOLVED'
                              ? 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
                              : 'border border-[#E5E7EB] bg-white text-[#111111]'
                          }`}
                        >
                          {item.status === 'RESOLVED' ? 'Resolved' : 'Active'}
                        </span>
                        {item.isRead ? (
                          <span className="text-[11px] text-[#6B7280]">
                            Read
                          </span>
                        ) : null}
                        <span className="text-xs text-[#6B7280]">
                          {formatLoanDateTime(item.createdAt)}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <h3 className="text-sm font-semibold text-[#111111]">
                          {item.customerName}
                        </h3>
                        <span className="font-mono text-xs text-[#4B5563]">
                          {item.loanCode} · Installment #{item.installmentNumber}
                        </span>
                      </div>

                      <p className="mt-1 text-xs leading-relaxed text-[#4B5563]">
                        Due Date:{' '}
                        <span className="font-medium text-[#111111]">
                          {formatLoanDate(item.dueDate)}
                        </span>
                        {' · '}
                        Outstanding:{' '}
                        <span className="font-semibold tabular-nums text-[#111111]">
                          {INR_FORMATTER.format(item.outstandingAmount)}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!item.isRead ? (
                        <button
                          type="button"
                          onClick={() => handleMarkOneRead(item)}
                          disabled={isMutating}
                          className={APP_UI.rowBtn}
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Mark as Read
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => handleOpenDestination(item)}
                        className={APP_UI.rowBtn}
                      >
                        <span>View Details</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {pagination.total > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] bg-white px-4 py-3 text-xs text-[#6B7280]">
              <p>
                Total:{' '}
                <span className="font-medium text-[#111111]">
                  {pagination.total}
                </span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1 || isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className={APP_UI.rowBtn}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <span className="px-2 font-medium text-[#111111]">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages || isLoading}
                  onClick={() =>
                    setPage((p) => Math.min(pagination.totalPages, p + 1))
                  }
                  className={APP_UI.rowBtn}
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </AdminLayout>
  )
}
