import { useCallback, useEffect, useRef, useState } from 'react'
import { AuthContext } from '../hooks/useAuth'
import { onSessionExpired } from '../services/api'
import {
  fetchCurrentUser,
  hasSessionHint,
  logout as logoutApi,
  refreshSession,
} from '../services/authService'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [isAuthReady, setIsAuthReady] = useState(() => !hasSessionHint())
  const lastRefreshAtRef = useRef(0)

  useEffect(() => {
    const unsubscribe = onSessionExpired(() => {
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
          setUser(session.user)
          lastRefreshAtRef.current = Date.now()
        }
      } catch {
        if (active) {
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

  const refreshCurrentUser = useCallback(async ({ force = false } = {}) => {
    const now = Date.now()
    if (!force && now - lastRefreshAtRef.current < 1500) {
      return null
    }
    lastRefreshAtRef.current = now
    try {
      const freshUser = await fetchCurrentUser()
      if (freshUser) {
        setUser(freshUser)
      }
      return freshUser
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    if (!user) return undefined

    const handleFocus = () => {
      if (document.visibilityState === 'hidden') return
      refreshCurrentUser()
    }

    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleFocus)
    return () => {
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleFocus)
    }
  }, [user, refreshCurrentUser])

  const setAuthenticatedUser = (nextUser) => {
    setUser(nextUser || null)
    lastRefreshAtRef.current = Date.now()
    setIsAuthReady(true)
  }

  const signOut = async () => {
    await logoutApi()
    setUser(null)
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthReady,
        setAuthenticatedUser,
        refreshCurrentUser,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
