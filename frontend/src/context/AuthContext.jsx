import { useEffect, useState } from 'react'
import { AuthContext } from '../hooks/useAuth'
import { onSessionExpired } from '../services/api'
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

const IDLE_PREFETCH_BY_ROLE = {
  Admin: ['/dashboard', '/dashboard/customers', '/dashboard/loans', '/dashboard/collections'],
  Manager: ['/manager/customers', '/manager/loans', '/manager/collections'],
  Collector: ['/dashboard/collector-dashboard', '/dashboard/my-customers', '/dashboard/collections'],
  Customer: ['/dashboard/my-dashboard', '/dashboard/loans', '/dashboard/payments'],
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [isAuthReady, setIsAuthReady] = useState(() => !hasSessionHint())

  useEffect(() => {
    setCacheScope('tenant', buildTenantScopeKey(user))
    if (!user?.role) return undefined
    return scheduleIdlePrefetch(IDLE_PREFETCH_BY_ROLE[user.role] || [])
  }, [user])

  useEffect(() => {
    const unsubscribe = onSessionExpired(() => {
      clearCacheNamespace('tenant')
      setUser(null)
      setIsAuthReady(true)
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!hasSessionHint()) return undefined

    let active = true
    async function restoreSession() {
      try {
        const session = await refreshSession()
        if (active && session?.user) {
          setCacheScope('tenant', buildTenantScopeKey(session.user))
          setUser(session.user)
        }
      } catch {
        if (active) {
          clearCacheNamespace('tenant')
          setUser(null)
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

  const setAuthenticatedUser = (nextUser) => {
    setCacheScope('tenant', buildTenantScopeKey(nextUser))
    setUser(nextUser || null)
    setIsAuthReady(true)
  }

  const signOut = async () => {
    try {
      await logoutApi()
    } finally {
      clearCacheNamespace('tenant')
      setUser(null)
    }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthReady,
        setAuthenticatedUser,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
