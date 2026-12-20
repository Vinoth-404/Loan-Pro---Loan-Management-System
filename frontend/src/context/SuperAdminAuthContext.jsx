import { useEffect, useState } from 'react'
import { SuperAdminAuthContext } from '../hooks/useSuperAdminAuth'
import { onSuperAdminSessionExpired } from '../services/superAdminApi'
import {
  hasSuperAdminSessionHint,
  logoutSuperAdmin,
  refreshSuperAdminSession,
} from '../services/superAdminService'

export function SuperAdminAuthProvider({ children }) {
  const [superAdmin, setSuperAdmin] = useState(null)
  const [sessionNotice, setSessionNotice] = useState('')
  const [isAuthReady, setIsAuthReady] = useState(
    () => !hasSuperAdminSessionHint()
  )

  useEffect(() => {
    const unsubscribe = onSuperAdminSessionExpired(() => {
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
          setSuperAdmin(session.user)
        }
      } catch {
        if (active) {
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
    setSuperAdmin(nextUser || null)
    if (nextUser) {
      setSessionNotice('')
    }
    setIsAuthReady(true)
  }

  const clearSuperAdminSession = (notice = '') => {
    setSessionNotice(notice || '')
    setSuperAdmin(null)
    setIsAuthReady(true)
  }

  const clearSessionNotice = () => {
    setSessionNotice('')
  }

  const signOutSuperAdmin = async () => {
    await logoutSuperAdmin()
    setSessionNotice('')
    setSuperAdmin(null)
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
