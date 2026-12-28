import { useCallback, useEffect, useRef, useState } from 'react'
import { SuperAdminAuthContext } from '../hooks/useSuperAdminAuth'
import {
  advanceSuperAdminSession,
  clearSuperAdminAccessToken,
  ensureFreshSuperAdminAccessToken,
  extractSuperAdminApiError,
  getSuperAdminAccessToken,
  markSuperAdminSessionHint,
  onSuperAdminSessionExpired,
  onSuperAdminTokenUpdated,
  setSuperAdminSessionScope,
  subscribeSuperAdminAuthEvents,
} from '../services/superAdminApi'
import {
  hasSuperAdminSessionHint,
  logoutSuperAdmin,
  refreshSuperAdminSession,
} from '../services/superAdminService'
import {
  buildPlatformScopeKey,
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

const SUPER_ADMIN_IDLE_PREFETCH = [
  '/super-admin/dashboard',
  '/super-admin/companies',
  '/super-admin/deletion-requests',
  '/super-admin/closure-requests',
  '/super-admin/settings',
]

export function SuperAdminAuthProvider({ children }) {
  const [superAdmin, setSuperAdmin] = useState(null)
  const [sessionNotice, setSessionNotice] = useState('')
  const [sessionRestoreError, setSessionRestoreError] = useState('')
  const [sessionConnectionIssue, setSessionConnectionIssue] = useState('')
  const [isAuthReady, setIsAuthReady] = useState(
    () => !hasSuperAdminSessionHint()
  )

  const superAdminRef = useRef(superAdmin)
  const proactiveTimerRef = useRef(null)

  const clearProactiveTimer = useCallback(() => {
    if (proactiveTimerRef.current) {
      clearTimeout(proactiveTimerRef.current)
      proactiveTimerRef.current = null
    }
  }, [])

  const runProactiveRefresh = useCallback(async ({ force = false } = {}) => {
    if (!superAdminRef.current) return null
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSessionConnectionIssue(
        'Offline — waiting for network connection to refresh Super Admin session.'
      )
      return null
    }
    try {
      const res = await ensureFreshSuperAdminAccessToken({ force })
      setSessionConnectionIssue('')
      if (res?.user) {
        setSuperAdminSessionScope(res.user)
        setCacheScope('platform', buildPlatformScopeKey(res.user))
        setSuperAdmin((prev) => ({ ...(prev || {}), ...res.user }))
      }
      return res
    } catch (error) {
      if (isStaleSessionError(error)) return null
      if (isTransientSessionError(error)) {
        setSessionConnectionIssue(
          extractSuperAdminApiError(
            error,
            'Server temporarily unavailable. Your Super Admin session is preserved and will retry automatically.'
          )
        )
        return null
      }
      return null
    }
  }, [])

  const scheduleNextProactiveRefresh = useCallback(() => {
    clearProactiveTimer()
    if (!superAdminRef.current) return
    const token = getSuperAdminAccessToken()
    if (!token) return

    const delayMs = getProactiveRefreshDelayMs(token, 60)
    if (delayMs === null) return

    proactiveTimerRef.current = setTimeout(() => {
      proactiveTimerRef.current = null
      runProactiveRefresh()
    }, delayMs)
  }, [clearProactiveTimer, runProactiveRefresh])

  useEffect(() => {
    superAdminRef.current = superAdmin
    setSuperAdminSessionScope(superAdmin)
    setCacheScope('platform', buildPlatformScopeKey(superAdmin))
    scheduleNextProactiveRefresh()
    if (!superAdmin) return clearProactiveTimer
    const cancelPrefetch = scheduleIdlePrefetch(SUPER_ADMIN_IDLE_PREFETCH)
    return () => {
      cancelPrefetch?.()
    }
  }, [superAdmin, clearProactiveTimer, scheduleNextProactiveRefresh])

  useEffect(() => {
    return () => clearProactiveTimer()
  }, [clearProactiveTimer])

  useEffect(() => {
    return onSuperAdminTokenUpdated(({ user: syncedUser, fromCrossTabSync } = {}) => {
      setSessionConnectionIssue('')
      if (syncedUser && superAdminRef.current) {
        setCacheScope('platform', buildPlatformScopeKey(syncedUser))
        setSuperAdmin((prev) => ({ ...(prev || {}), ...syncedUser }))
      }
      if (fromCrossTabSync) {
        setSessionNotice('')
      }
      scheduleNextProactiveRefresh()
    })
  }, [scheduleNextProactiveRefresh])

  const restoreSession = useCallback(async () => {
    if (!hasSuperAdminSessionHint()) {
      setIsAuthReady(true)
      return null
    }
    setSessionRestoreError('')
    try {
      const session = await refreshSuperAdminSession()
      if (session?.user) {
        setSuperAdminSessionScope(session.user)
        setCacheScope('platform', buildPlatformScopeKey(session.user))
        setSuperAdmin(session.user)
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
          extractSuperAdminApiError(
            error,
            'Unable to verify Super Admin session because the server is unreachable.'
          )
        )
        return null
      }
      clearCacheNamespace('platform')
      markSuperAdminSessionHint(false)
      setSuperAdmin(null)
      setSessionRestoreError('')
      setSessionConnectionIssue('')
      return null
    } finally {
      setIsAuthReady(true)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = onSuperAdminSessionExpired(() => {
      clearProactiveTimer()
      clearCacheNamespace('platform')
      setSuperAdmin(null)
      setSessionRestoreError('')
      setSessionConnectionIssue('')
      setSessionNotice('Your Super Admin session has expired. Please sign in again.')
      setIsAuthReady(true)
    })
    return unsubscribe
  }, [clearProactiveTimer])

  useEffect(() => {
    if (!hasSuperAdminSessionHint()) return undefined
    Promise.resolve().then(() => restoreSession())
    return undefined
  }, [restoreSession])

  useEffect(() => {
    const handleWakeOrReconnect = () => {
      executeWakeSessionCheck({
        hasActiveUser: Boolean(superAdminRef.current),
        getToken: getSuperAdminAccessToken,
        onOffline: () =>
          setSessionConnectionIssue(
            'Offline — waiting for network connection to refresh Super Admin session.'
          ),
        refreshNow: () => runProactiveRefresh(),
        scheduleNext: () => scheduleNextProactiveRefresh(),
        canRestore: Boolean(hasSuperAdminSessionHint() && sessionRestoreError),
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

  useEffect(() => {
    if (!sessionConnectionIssue || !superAdmin) return undefined
    const retryTimer = setTimeout(() => {
      runProactiveRefresh()
    }, 15_000)
    return () => clearTimeout(retryTimer)
  }, [sessionConnectionIssue, superAdmin, runProactiveRefresh])

  useEffect(() => {
    return subscribeSuperAdminAuthEvents((event) => {
      if (!event?.type) return

      if (event.type === 'LOGOUT') {
        clearProactiveTimer()
        advanceSuperAdminSession({ abortPending: true })
        clearSuperAdminAccessToken()
        markSuperAdminSessionHint(false)
        clearCacheNamespace('platform')
        setSuperAdmin(null)
        setSessionRestoreError('')
        setSessionConnectionIssue('')
        setSessionNotice('Super Admin session was signed out in another tab.')
        setIsAuthReady(true)
        return
      }

      if (event.type === 'LOGIN') {
        const current = superAdminRef.current
        const nextId = event.payload?.userId
        if (!current || Number(current.id) !== Number(nextId)) {
          clearProactiveTimer()
          advanceSuperAdminSession({ abortPending: true })
          clearSuperAdminAccessToken()
          clearCacheNamespace('platform')
          setSuperAdmin(null)
          setSessionConnectionIssue('')
          restoreSession()
        }
      }
    })
  }, [clearProactiveTimer, restoreSession])

  const setAuthenticatedSuperAdmin = (nextUser) => {
    const resolved = nextUser || null
    superAdminRef.current = resolved
    setSuperAdminSessionScope(resolved)
    setCacheScope('platform', buildPlatformScopeKey(resolved))
    setSuperAdmin(resolved)
    if (resolved) {
      setSessionNotice('')
      setSessionRestoreError('')
      setSessionConnectionIssue('')
    }
    setIsAuthReady(true)
  }

  const clearSuperAdminSession = (notice = '') => {
    clearProactiveTimer()
    superAdminRef.current = null
    advanceSuperAdminSession({ abortPending: true })
    clearSuperAdminAccessToken()
    markSuperAdminSessionHint(false)
    clearCacheNamespace('platform')
    setSessionNotice(notice || '')
    setSessionRestoreError('')
    setSessionConnectionIssue('')
    setSuperAdmin(null)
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

  const signOutSuperAdmin = async () => {
    clearProactiveTimer()
    superAdminRef.current = null
    try {
      await logoutSuperAdmin()
    } finally {
      clearCacheNamespace('platform')
      setSessionNotice('')
      setSessionRestoreError('')
      setSessionConnectionIssue('')
      setSuperAdmin(null)
    }
  }

  return (
    <SuperAdminAuthContext.Provider
      value={{
        superAdmin,
        sessionNotice,
        sessionRestoreError,
        sessionConnectionIssue,
        isAuthReady,
        setAuthenticatedSuperAdmin,
        clearSuperAdminSession,
        clearSessionNotice,
        retryRestoreSession,
        retryConnection,
        signOutSuperAdmin,
      }}
    >
      {children}
    </SuperAdminAuthContext.Provider>
  )
}
