import { useEffect, useState } from 'react'
import { AuthContext } from '../hooks/useAuth'
import { onSessionExpired } from '../services/api'
import {
  hasSessionHint,
  logout as logoutApi,
  refreshSession,
} from '../services/authService'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [isAuthReady, setIsAuthReady] = useState(() => !hasSessionHint())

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

  const setAuthenticatedUser = (nextUser) => {
    setUser(nextUser || null)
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
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
