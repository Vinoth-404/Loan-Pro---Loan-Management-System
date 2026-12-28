import { useCallback, useEffect, useRef, useState } from 'react'
import { AuthContext } from '../hooks/useAuth'
import {
  advanceTenantSession,
  clearAccessToken,
  ensureFreshAccessToken,
  extractApiError,
  getAccessToken,
  markSessionHint,
  onSessionExpired,
  onTenantTokenUpdated,
  setTenantSessionScope,
  subscribeTenantAuthEvents,
} from '../services/api'
import {
  hasSessionHint,
  logout as logoutApi,
  refreshSession,
} from '../services/authService'
import {
  buildTenantScopeKey,
  clearCacheNamespace,
  setCacheScope,
} from '../utils/queryCache'
import { scheduleIdlePrefetch } from '../utils/routeLoaders'
import {
  executeWakeSessionCheck,
  getProactiveRefreshDelayMs,
  isStaleSessionError,
  isTransientSessionError,
} from '../utils/sessionRuntime'

const IDLE_PREFETCH_BY_ROLE = {
  Admin: ['/dashboard', '/dashboard/customers', '/dashboard/loans', '/dashboard/collections'],
  Manager: ['/manager/customers', '/manager/loans', '/manager/collections'],
  Collector: ['/dashboard/collector-dashboard', '/dashboard/my-customers', '/dashboard/collections'],
  Customer: ['/dashboard/my-dashboard', '/dashboard/loans', '/dashboard/payments'],
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [sessionNotice, setSessionNotice] = useState('')
  const [sessionRestoreError, setSessionRestoreError] = useState('')
  const [sessionConnectionIssue, setSessionConnectionIssue] = useState('')
  const [isAuthReady, setIsAuthReady] = useState(() => !hasSessionHint())

  const userRef = useRef(user)
  const proactiveTimerRef = useRef(null)

  const clearProactiveTimer = useCallback(() => {
    if (proactiveTimerRef.current) {
      clearTimeout(proactiveTimerRef.current)
      proactiveTimerRef.current = null
    }
  }, [])

  const runProactiveRefresh = useCallback(async ({ force = false } = {}) => {
    if (!userRef.current) return null
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSessionConnectionIssue(
        'Offline — waiting for network connection to refresh your session.'
      )
      return null
    }
    try {
      const res = await ensureFreshAccessToken({ force })
      setSessionConnectionIssue('')
      if (res?.user) {
        setTenantSessionScope(res.user)
        setCacheScope('tenant', buildTenantScopeKey(res.user))
        setUser((prev) => ({ ...(prev || {}), ...res.user }))
      }
      return res
    } catch (error) {
      if (isStaleSessionError(error)) return null
      if (isTransientSessionError(error)) {
        setSessionConnectionIssue(
          extractApiError(
            error,
            'Server temporarily unavailable. Your session is preserved and will retry automatically.'
          )
        )
        return null
      }
      return null
    }
  }, [])

  const scheduleNextProactiveRefresh = useCallback(() => {
    clearProactiveTimer()
    if (!userRef.current) return
    const token = getAccessToken()
    if (!token) return

    const delayMs = getProactiveRefreshDelayMs(token, 60)
    if (delayMs === null) return

    proactiveTimerRef.current = setTimeout(() => {
      proactiveTimerRef.current = null
      runProactiveRefresh()
    }, delayMs)
  }, [clearProactiveTimer, runProactiveRefresh])

  useEffect(() => {
    userRef.current = user
    setTenantSessionScope(user)
    setCacheScope('tenant', buildTenantScopeKey(user))
    scheduleNextProactiveRefresh()
    if (!user?.role) return clearProactiveTimer
    const cancelPrefetch = scheduleIdlePrefetch(
      IDLE_PREFETCH_BY_ROLE[user.role] || []
    )
    return () => {
      cancelPrefetch?.()
    }
  }, [user, clearProactiveTimer, scheduleNextProactiveRefresh])

  useEffect(() => {
    return () => clearProactiveTimer()
  }, [clearProactiveTimer])

  useEffect(() => {
    return onTenantTokenUpdated(({ user: syncedUser, fromCrossTabSync } = {}) => {
      setSessionConnectionIssue('')
      if (syncedUser && userRef.current) {
        setCacheScope('tenant', buildTenantScopeKey(syncedUser))
        setUser((prev) => ({ ...(prev || {}), ...syncedUser }))
      }
      if (fromCrossTabSync) {
        setSessionNotice('')
      }
      scheduleNextProactiveRefresh()
    })
  }, [scheduleNextProactiveRefresh])

  const restoreSession = useCallback(async () => {
    if (!hasSessionHint()) {
      setIsAuthReady(true)
      return null
    }
    setSessionRestoreError('')
    try {
      const session = await refreshSession()
      if (session?.user) {
        setTenantSessionScope(session.user)
        setCacheScope('tenant', buildTenantScopeKey(session.user))
        setUser(session.user)
        setSessionNotice('')
        setSessionRestoreError('')
        setSessionConnectionIssue('')
      }
      return session?.user || null
    } catch (error) {
      if (isStaleSessionError(error)) {
        return null
      }
      if (isTransientSessionError(error)) {
        setSessionRestoreError(
          extractApiError(
            error,
            'Unable to verify your session because the server is unreachable.'
          )
        )
        return null
      }
      clearCacheNamespace('tenant')
      markSessionHint(false)
      setUser(null)
      setSessionRestoreError('')
      setSessionConnectionIssue('')
      return null
    } finally {
      setIsAuthReady(true)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = onSessionExpired((reason) => {
      clearProactiveTimer()
      clearCacheNamespace('tenant')
      setUser(null)
      setSessionRestoreError('')
      setSessionConnectionIssue('')
      setSessionNotice(
        reason === 'restricted'
          ? 'Your account session is no longer active. Please sign in or contact support.'
          : 'Your session has expired. Please sign in again.'
      )
      setIsAuthReady(true)
    })
    return unsubscribe
  }, [clearProactiveTimer])

  useEffect(() => {
    if (!hasSessionHint()) return undefined
    Promise.resolve().then(() => restoreSession())
    return undefined
  }, [restoreSession])

  // Proactively check token freshness on tab wake / focus / bfcache restore / reconnect
  useEffect(() => {
    const handleWakeOrReconnect = () => {
      executeWakeSessionCheck({
        hasActiveUser: Boolean(userRef.current),
        getToken: getAccessToken,
        onOffline: () =>
          setSessionConnectionIssue(
            'Offline — waiting for network connection to refresh your session.'
          ),
        refreshNow: () => runProactiveRefresh(),
        scheduleNext: () => scheduleNextProactiveRefresh(),
        canRestore: Boolean(hasSessionHint() && sessionRestoreError),
        restoreSession: () => restoreSession(),
      })
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleWakeOrReconnect()
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('focus', handleWakeOrReconnect)
    window.addEventListener('pageshow', handleWakeOrReconnect)
    window.addEventListener('online', handleWakeOrReconnect)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('focus', handleWakeOrReconnect)
      window.removeEventListener('pageshow', handleWakeOrReconnect)
      window.removeEventListener('online', handleWakeOrReconnect)
    }
  }, [
    restoreSession,
    runProactiveRefresh,
    scheduleNextProactiveRefresh,
    sessionRestoreError,
  ])

  // Gentle auto-retry while a transient connection issue persists in an active session
  useEffect(() => {
    if (!sessionConnectionIssue || !user) return undefined
    const retryTimer = setTimeout(() => {
      runProactiveRefresh()
    }, 15_000)
    return () => clearTimeout(retryTimer)
  }, [sessionConnectionIssue, user, runProactiveRefresh])

  // Synchronize logout and account switching across browser tabs
  useEffect(() => {
    return subscribeTenantAuthEvents((event) => {
      if (!event?.type) return

      if (event.type === 'LOGOUT') {
        clearProactiveTimer()
        advanceTenantSession({ abortPending: true })
        clearAccessToken()
        markSessionHint(false)
        clearCacheNamespace('tenant')
        setUser(null)
        setSessionRestoreError('')
        setSessionConnectionIssue('')
        setSessionNotice('You were signed out in another tab.')
        setIsAuthReady(true)
        return
      }

      if (event.type === 'LOGIN') {
        const nextSummary = event.payload
        const current = userRef.current
        const isDifferentUser =
          !current ||
          Number(current.id) !== Number(nextSummary?.userId) ||
          Number(current.companyId || 0) !== Number(nextSummary?.companyId || 0) ||
          current.role !== nextSummary?.role

        if (isDifferentUser) {
          clearProactiveTimer()
          advanceTenantSession({ abortPending: true })
          clearAccessToken()
          clearCacheNamespace('tenant')
          setUser(null)
          setSessionConnectionIssue('')
          restoreSession()
        }
      }
    })
  }, [clearProactiveTimer, restoreSession])

  const setAuthenticatedUser = (nextUser) => {
    const resolved = nextUser || null
    userRef.current = resolved
    setTenantSessionScope(resolved)
    setCacheScope('tenant', buildTenantScopeKey(resolved))
    setUser(resolved)
    if (resolved) {
      setSessionNotice('')
      setSessionRestoreError('')
      setSessionConnectionIssue('')
    }
    setIsAuthReady(true)
  }

  const clearSessionNotice = () => {
    setSessionNotice('')
  }

  const retryRestoreSession = () => {
    setIsAuthReady(false)
    return restoreSession()
  }

  const retryConnection = () => {
    return runProactiveRefresh({ force: true })
  }

  const signOut = async () => {
    clearProactiveTimer()
    userRef.current = null
    try {
      await logoutApi()
    } finally {
      clearCacheNamespace('tenant')
      setSessionNotice('')
      setSessionRestoreError('')
      setSessionConnectionIssue('')
      setUser(null)
    }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthReady,
        sessionNotice,
        sessionRestoreError,
        sessionConnectionIssue,
        setAuthenticatedUser,
        clearSessionNotice,
        retryRestoreSession,
        retryConnection,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
