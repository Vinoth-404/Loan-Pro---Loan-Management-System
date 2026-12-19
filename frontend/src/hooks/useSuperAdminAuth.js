import { createContext, useContext } from 'react'

export const SuperAdminAuthContext = createContext(null)

export function useSuperAdminAuth() {
  const context = useContext(SuperAdminAuthContext)
  if (!context) {
    throw new Error(
      'useSuperAdminAuth must be used within a SuperAdminAuthProvider'
    )
  }
  return context
}
