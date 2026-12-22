import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Bell, Check, CheckCheck, RefreshCw } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { extractApiError } from '../../services/api'
import {
  getNotifications,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  subscribeNotificationChanges,
} from '../../services/notificationService'
import {
  formatLoanDate,
  formatLoanDateTime,
  INR_FORMATTER,
} from '../../utils/loanFormat'
import {
  getNotificationsPagePath,
  resolveNotificationNavigation,
} from '../../utils/notificationNavigation'

function getTypeBadge(item) {
  if (item.status === 'RESOLVED') {
    return {
      label: 'Settled',
      cls: 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]',
    }
  }
  if (item.notificationType === 'OVERDUE') {
    return {
      label: 'Overdue',
      cls: 'bg-[#111111] text-white',
    }
  }
  return {
    label: 'Due Today',
    cls: 'border border-[#111111] bg-white text-[#111111]',
  }
}

export default function NotificationBellMenu() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const containerRef = useRef(null)

  const [isOpen, setIsOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const [items, setItems] = useState([])
  const [isLoadingList, setIsLoadingList] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [navNotice, setNavNotice] = useState('')

  const userId = user?.id || null
  const companyId = user?.companyId || null
  const role = user?.role || ''

  const loadUnreadCount = useCallback(
    (signal, forceRefresh = false) => {
      if (!userId || role === 'Super Admin') return Promise.resolve()
      return getUnreadNotificationCount(signal, { forceRefresh })
        .then((summary) => {
          setUnreadCount(Number(summary?.unreadCount || 0))
        })
        .catch(() => {
          // Non-blocking badge fetch
        })
    },
    [userId, role],
  )

  const loadDropdownList = useCallback(
    (signal, forceRefresh = true) => {
      if (!userId || role === 'Super Admin') return Promise.resolve()
      setIsLoadingList(true)
      setErrorMessage('')
      return getNotifications({ page: 1, limit: 8 }, signal, { forceRefresh })
        .then((data) => {
          setItems(Array.isArray(data?.items) ? data.items : [])
          if (data?.summary) {
            setUnreadCount(Number(data.summary.unreadCount || 0))
          }
        })
        .catch((err) => {
          if (err?.name !== 'CanceledError' && err?.name !== 'AbortError') {
            setErrorMessage(
              extractApiError(err, 'Unable to load notifications.'),
            )
          }
        })
        .finally(() => {
          setIsLoadingList(false)
        })
    },
    [userId, role],
  )

  useEffect(() => {
    if (!userId || role === 'Super Admin') return undefined
    const controller = new AbortController()
    loadUnreadCount(controller.signal, false)

    const unsubscribe = subscribeNotificationChanges(() => {
      loadUnreadCount(undefined, true)
      if (isOpen) {
        loadDropdownList(undefined, true)
      }
    })

    return () => {
      controller.abort()
      unsubscribe()
    }
  }, [userId, companyId, role, isOpen, loadUnreadCount, loadDropdownList])

  useEffect(() => {
    if (!isOpen) return undefined
    let active = true
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (active) {
        loadDropdownList(controller.signal, true)
      }
    })

    const handleOutside = (event) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target)
      ) {
        setIsOpen(false)
      }
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      active = false
      controller.abort()
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, loadDropdownList])

  if (!user || role === 'Super Admin') return null

  const handleToggle = () => {
    setNavNotice('')
    setIsOpen((prev) => !prev)
  }

  const handleMarkOneRead = async (event, item) => {
    event.stopPropagation()
    if (isMutating || item.isRead) return
    setIsMutating(true)
    try {
      const res = await markNotificationRead(item.id)
      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id ? { ...row, isRead: true } : row,
        ),
      )
      if (res?.summary) {
        setUnreadCount(Number(res.summary.unreadCount || 0))
      }
    } catch (err) {
      setErrorMessage(extractApiError(err, 'Unable to update notification.'))
    } finally {
      setIsMutating(false)
    }
  }

  const handleMarkAllRead = async () => {
    if (isMutating || unreadCount === 0) return
    setIsMutating(true)
    try {
      const res = await markAllNotificationsRead()
      setItems((prev) => prev.map((row) => ({ ...row, isRead: true })))
      if (res?.summary) {
        setUnreadCount(Number(res.summary.unreadCount || 0))
      } else {
        setUnreadCount(0)
      }
    } catch (err) {
      setErrorMessage(extractApiError(err, 'Unable to mark notifications read.'))
    } finally {
      setIsMutating(false)
    }
  }

  const handleOpenItem = async (item) => {
    setNavNotice('')
    if (!item.isRead) {
      try {
        const res = await markNotificationRead(item.id)
        setItems((prev) =>
          prev.map((row) =>
            row.id === item.id ? { ...row, isRead: true } : row,
          ),
        )
        if (res?.summary) {
          setUnreadCount(Number(res.summary.unreadCount || 0))
        }
      } catch {
        // Proceed with permission-validated navigation even if read sync fails
      }
    }

    const target = resolveNotificationNavigation(item, user)
    if (!target.allowed || !target.to) {
      setNavNotice(target.reason || 'Permission denied for destination.')
      return
    }

    setIsOpen(false)
    navigate(target.to)
  }

  const viewAllPath = getNotificationsPagePath(user)
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount)

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications'
        }
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] sm:h-9 sm:w-9"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span className="absolute -right-1 -top-1 inline-flex min-w-[1.125rem] items-center justify-center rounded-full bg-[#111111] px-1 py-0.5 text-[10px] font-semibold leading-none tabular-nums text-white">
            {badgeText}
          </span>
        ) : null}
      </button>

      {isOpen ? (
        <div
          role="dialog"
          aria-label="Recent notifications"
          className="fixed inset-x-3 top-[4.25rem] z-50 overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-xl sm:inset-x-auto sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[#111111]">
                Notifications
              </h2>
              {unreadCount > 0 ? (
                <span className="rounded-full bg-[#111111] px-2 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                  {unreadCount}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={isMutating || unreadCount === 0}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#111111] hover:bg-[#F3F4F6] disabled:cursor-not-allowed disabled:text-[#9CA3AF]"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Mark all read
              </button>
              <button
                type="button"
                onClick={() => loadDropdownList(undefined, true)}
                disabled={isLoadingList}
                aria-label="Refresh notifications"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111111] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingList ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {navNotice ? (
            <div className="border-b border-[#E5E7EB] bg-[#F3F4F6] px-4 py-2 text-xs text-[#111111]">
              {navNotice}
            </div>
          ) : null}

          <div className="max-h-[24rem] overflow-y-auto">
            {isLoadingList && items.length === 0 ? (
              <div className="divide-y divide-[#E5E7EB]">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="space-y-2 px-4 py-3 animate-pulse">
                    <div className="h-3.5 w-24 rounded bg-[#E5E7EB]" />
                    <div className="h-3.5 w-48 rounded bg-[#F3F4F6]" />
                    <div className="h-3 w-36 rounded bg-[#F3F4F6]" />
                  </div>
                ))}
              </div>
            ) : errorMessage && items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                <p className="text-xs text-[#4B5563]">{errorMessage}</p>
                <button
                  type="button"
                  onClick={() => loadDropdownList(undefined, true)}
                  className="rounded-lg border border-[#111111] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F3F4F6]"
                >
                  Retry
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                <Bell className="h-5 w-5 text-[#9CA3AF]" aria-hidden="true" />
                <p className="text-xs text-[#6B7280]">
                  No due today or overdue notifications.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[#E5E7EB]">
                {items.map((item) => {
                  const badge = getTypeBadge(item)
                  const isUnreadActive =
                    !item.isRead && item.status === 'ACTIVE'
                  return (
                    <li
                      key={item.id}
                      onClick={() => handleOpenItem(item)}
                      className={`cursor-pointer px-4 py-3 transition-colors hover:bg-[#F3F4F6] ${
                        isUnreadActive ? 'bg-[#FAFAFA]' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isUnreadActive ? (
                            <span
                              aria-label="Unread"
                              className="h-2 w-2 shrink-0 rounded-full bg-[#111111]"
                            />
                          ) : null}
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          <span className="font-mono text-[11px] font-medium text-[#4B5563]">
                            {item.loanCode} · #{item.installmentNumber}
                          </span>
                        </div>
                        {!item.isRead ? (
                          <button
                            type="button"
                            onClick={(e) => handleMarkOneRead(e, item)}
                            disabled={isMutating}
                            title="Mark as read"
                            aria-label="Mark notification as read"
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#111111] hover:bg-[#E5E7EB]"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            Read
                          </button>
                        ) : null}
                      </div>

                      <div className="mt-1.5 flex items-baseline justify-between gap-2">
                        <p className="truncate text-xs font-semibold text-[#111111]">
                          {item.customerName}
                        </p>
                        <p className="shrink-0 text-xs font-semibold tabular-nums text-[#111111]">
                          {INR_FORMATTER.format(item.outstandingAmount)}
                        </p>
                      </div>

                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#6B7280]">
                        <span>Due: {formatLoanDate(item.dueDate)}</span>
                        <span className="truncate">
                          {formatLoanDateTime(item.createdAt)}
                        </span>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-[#E5E7EB] bg-[#FAFAFA] px-4 py-2.5 text-center">
            <Link
              to={viewAllPath}
              onClick={() => setIsOpen(false)}
              className="text-xs font-semibold text-[#111111] hover:underline"
            >
              View All Notifications
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  )
}
