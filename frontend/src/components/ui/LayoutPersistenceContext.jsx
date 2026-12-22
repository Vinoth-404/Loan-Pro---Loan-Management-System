import { createContext, useContext } from 'react'

export const LayoutPersistenceContext = createContext(null)

export function usePersistentLayout() {
  return useContext(LayoutPersistenceContext)
}
