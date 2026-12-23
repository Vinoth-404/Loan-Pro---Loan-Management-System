import { useCallback, useEffect, useRef, useState } from 'react'
import { SuperAdminAuthContext } from '../hooks/useSuperAdminAuth'
import {
  advanceSuperAdminSession,
  clearSuperAdminAccessToken,
  ensureFreshSuperAdminAccessToken,
  extractSuperAdminApiError,
  markSuperAdminSessionHint,
  onSuperAdminSessionExpired,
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
  isStaleSessionError,
  isTransientSessionError,
} from '../utils/sessionRuntime'

const SUPER_ADMIN_IDLE_PREFETCH = [
  '/super-admin/dashboard',
  '/super-admin/companies',
  '/super-admin/deletion-requests',
  '/super-admin/settings',
]

export function SuperAdminAuthProvider({ children }) {
  const [superAdmin, setSuperAdmin] = useState(null)
  const [sessionNotice, setSessionNotice] = useState('')
  const [sessionRestoreError, setSessionRestoreError] = useState('')
  const [isAuthReady, setIsAuthReady] = useState(
    () => !hasSuperAdminSessionHint()
  )

  const superAdminRef = useRef(superAdmin)

  useEffect(() => {
    superAdminRef.current = superAdmin
    setCacheScope('platform', buildPlatformScopeKey(superAdmin))
    if (!superAdmin) return undefined
    return scheduleIdlePrefetch(SUPER_ADMIN_IDLE_PREFETCH)
  }, [superAdmin])

  const restoreSession = useCallback(async () => {
    if (!hasSuperAdminSessionHint()) {
      setIsAuthReady(true)
      return null
    }
    setSessionRestoreError('')
    try {
      const session = await refreshSuperAdminSession()
      if (session?.user) {
        setCacheScope('platform', buildPlatformScopeKey(session.user))
        setSuperAdmin(session.user)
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
      return null
    } finally {
      setIsAuthReady(true)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = onSuperAdminSessionExpired(() => {
      clearCacheNamespace('platform')
      setSuperAdmin(null)
      setSessionRestoreError('')
      setSessionNotice('Your Super Admin session has expired. Please sign in again.')
      setIsAuthReady(true)
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!hasSuperAdminSessionHint()) return undefined
    Promise.resolve().then(() => restoreSession())
    return undefined
  }, [restoreSession])

  useEffect(() => {
    const handleWakeOrReconnect = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return
      }
      if (superAdminRef.current) {
        ensureFreshSuperAdminAccessToken().catch(() => {
          // Transient offline/5xx failures preserve state until next interaction
        })
      } else if (hasSuperAdminSessionHint() && sessionRestoreError) {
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

  useEffect(() => {
    return subscribeSuperAdminAuthEvents((event) => {
      if (!event?.type) return

      if (event.type === 'LOGOUT') {
        advanceSuperAdminSession({ abortPending: true })
        clearSuperAdminAccessToken()
        markSuperAdminSessionHint(false)
        clearCacheNamespace('platform')
        setSuperAdmin(null)
        setSessionRestoreError('')
        setSessionNotice('Super Admin session was signed out in another tab.')
        setIsAuthReady(true)
        return
      }

      if (event.type === 'LOGIN') {
        const current = superAdminRef.current
        const nextId = event.payload?.userId
        if (!current || Number(current.id) !== Number(nextId)) {
          advanceSuperAdminSession({ abortPending: true })
          clearSuperAdminAccessToken()
          clearCacheNamespace('platform')
          setSuperAdmin(null)
          restoreSession()
        }
      }
    })
  }, [restoreSession])

  const setAuthenticatedSuperAdmin = (nextUser) => {
    const resolved = nextUser || null
    superAdminRef.current = resolved
    setCacheScope('platform', buildPlatformScopeKey(resolved))
    setSuperAdmin(resolved)
    if (resolved) {
      setSessionNotice('')
      setSessionRestoreError('')
    }
    setIsAuthReady(true)
  }

  const clearSuperAdminSession = (notice = '') => {
    superAdminRef.current = null
    advanceSuperAdminSession({ abortPending: true })
    clearSuperAdminAccessToken()
    markSuperAdminSessionHint(false)
    clearCacheNamespace('platform')
    setSessionNotice(notice || '')
    setSessionRestoreError('')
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

  const signOutSuperAdmin = async () => {
    superAdminRef.current = null
    try {
      await logoutSuperAdmin()
    } finally {
      clearCacheNamespace('platform')
      setSessionNotice('')
      setSessionRestoreError('')
      setSuperAdmin(null)
    }
  }

  return (
    <SuperAdminAuthContext.Provider
      value={{
        superAdmin,
        sessionNotice,
        sessionRestoreError,
        isAuthReady,
        setAuthenticatedSuperAdmin,
        clearSuperAdminSession,
        clearSessionNotice,
        retryRestoreSession,
        signOutSuperAdmin,
      }}
    >
      {children}
    </SuperAdminAuthContext.Provider>
  )
}
