import { useCallback, useEffect, useRef, useState } from 'react'
import { AuthContext } from '../hooks/useAuth'
import {
  advanceTenantSession,
  clearAccessToken,
  ensureFreshAccessToken,
  extractApiError,
  markSessionHint,
  onSessionExpired,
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
  const [isAuthReady, setIsAuthReady] = useState(() => !hasSessionHint())

  const userRef = useRef(user)

  useEffect(() => {
    userRef.current = user
    setCacheScope('tenant', buildTenantScopeKey(user))
    if (!user?.role) return undefined
    return scheduleIdlePrefetch(IDLE_PREFETCH_BY_ROLE[user.role] || [])
  }, [user])

  const restoreSession = useCallback(async () => {
    if (!hasSessionHint()) {
      setIsAuthReady(true)
      return null
    }
    setSessionRestoreError('')
    try {
      const session = await refreshSession()
      if (session?.user) {
        setCacheScope('tenant', buildTenantScopeKey(session.user))
        setUser(session.user)
        setSessionNotice('')
        setSessionRestoreError('')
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
      return null
    } finally {
      setIsAuthReady(true)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = onSessionExpired((reason) => {
      clearCacheNamespace('tenant')
      setUser(null)
      setSessionRestoreError('')
      setSessionNotice(
        reason === 'restricted'
          ? 'Your account session is no longer active. Please sign in or contact support.'
          : 'Your session has expired. Please sign in again.'
      )
      setIsAuthReady(true)
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!hasSessionHint()) return undefined
    Promise.resolve().then(() => restoreSession())
    return undefined
  }, [restoreSession])

  // Proactively check token freshness on tab wake / reconnect and auto-retry transient restore failures
  useEffect(() => {
    const handleWakeOrReconnect = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return
      }
      if (userRef.current) {
        ensureFreshAccessToken().catch(() => {
          // Transient offline/5xx failures preserve session until next interaction
        })
      } else if (hasSessionHint() && sessionRestoreError) {
        restoreSession()
      }
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleWakeOrReconnect()
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('online', handleWakeOrReconnect)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('online', handleWakeOrReconnect)
    }
  }, [restoreSession, sessionRestoreError])

  // Synchronize logout and account switching across browser tabs
  useEffect(() => {
    return subscribeTenantAuthEvents((event) => {
      if (!event?.type) return

      if (event.type === 'LOGOUT') {
        advanceTenantSession({ abortPending: true })
        clearAccessToken()
        markSessionHint(false)
        clearCacheNamespace('tenant')
        setUser(null)
        setSessionRestoreError('')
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
          advanceTenantSession({ abortPending: true })
          clearAccessToken()
          clearCacheNamespace('tenant')
          setUser(null)
          restoreSession()
        }
      }
    })
  }, [restoreSession])

  const setAuthenticatedUser = (nextUser) => {
    const resolved = nextUser || null
    userRef.current = resolved
    setCacheScope('tenant', buildTenantScopeKey(resolved))
    setUser(resolved)
    if (resolved) {
      setSessionNotice('')
      setSessionRestoreError('')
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

  const signOut = async () => {
    userRef.current = null
    try {
      await logoutApi()
    } finally {
      clearCacheNamespace('tenant')
      setSessionNotice('')
      setSessionRestoreError('')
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
        setAuthenticatedUser,
        clearSessionNotice,
        retryRestoreSession,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
