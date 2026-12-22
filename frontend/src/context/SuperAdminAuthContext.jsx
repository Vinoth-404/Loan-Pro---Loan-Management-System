import { useEffect, useState } from 'react'
import { SuperAdminAuthContext } from '../hooks/useSuperAdminAuth'
import { onSuperAdminSessionExpired } from '../services/superAdminApi'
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

const SUPER_ADMIN_IDLE_PREFETCH = [
  '/super-admin/dashboard',
  '/super-admin/companies',
  '/super-admin/deletion-requests',
  '/super-admin/settings',
]

export function SuperAdminAuthProvider({ children }) {
  const [superAdmin, setSuperAdmin] = useState(null)
  const [sessionNotice, setSessionNotice] = useState('')
  const [isAuthReady, setIsAuthReady] = useState(
    () => !hasSuperAdminSessionHint()
  )

  useEffect(() => {
    setCacheScope('platform', buildPlatformScopeKey(superAdmin))
    if (!superAdmin) return undefined
    return scheduleIdlePrefetch(SUPER_ADMIN_IDLE_PREFETCH)
  }, [superAdmin])

  useEffect(() => {
    const unsubscribe = onSuperAdminSessionExpired(() => {
      clearCacheNamespace('platform')
      setSuperAdmin(null)
      setIsAuthReady(true)
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!hasSuperAdminSessionHint()) return undefined

    let active = true
    async function restoreSession() {
      try {
        const session = await refreshSuperAdminSession()
        if (active && session?.user) {
          setCacheScope('platform', buildPlatformScopeKey(session.user))
          setSuperAdmin(session.user)
        }
      } catch {
        if (active) {
          clearCacheNamespace('platform')
          setSuperAdmin(null)
        }
      } finally {
        if (active) {
          setIsAuthReady(true)
        }
      }
    }

    restoreSession()
    return () => {
      active = false
    }
  }, [])

  const setAuthenticatedSuperAdmin = (nextUser) => {
    setCacheScope('platform', buildPlatformScopeKey(nextUser))
    setSuperAdmin(nextUser || null)
    if (nextUser) {
      setSessionNotice('')
    }
    setIsAuthReady(true)
  }

  const clearSuperAdminSession = (notice = '') => {
    clearCacheNamespace('platform')
    setSessionNotice(notice || '')
    setSuperAdmin(null)
    setIsAuthReady(true)
  }

  const clearSessionNotice = () => {
    setSessionNotice('')
  }

  const signOutSuperAdmin = async () => {
    try {
      await logoutSuperAdmin()
    } finally {
      clearCacheNamespace('platform')
      setSessionNotice('')
      setSuperAdmin(null)
    }
  }

  return (
    <SuperAdminAuthContext.Provider
      value={{
        superAdmin,
        sessionNotice,
        isAuthReady,
        setAuthenticatedSuperAdmin,
        clearSuperAdminSession,
        clearSessionNotice,
        signOutSuperAdmin,
      }}
    >
      {children}
    </SuperAdminAuthContext.Provider>
  )
}
