import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  applyDocumentTheme,
  createThemeSynchronizer,
  normalizeTheme,
  persistTheme,
  readStoredTheme,
} from '../utils/themeRuntime'
import { ThemeContext } from './themeContextObject'

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => readStoredTheme())
  const syncRef = useRef(null)

  useEffect(() => {
    applyDocumentTheme(theme)
  }, [theme])

  useEffect(() => {
    const sync = createThemeSynchronizer({
      onRemoteTheme: (nextTheme) => {
        setThemeState((prev) => (prev === nextTheme ? prev : nextTheme))
      },
    })
    syncRef.current = sync
    return () => {
      sync.destroy()
      syncRef.current = null
    }
  }, [])

  const setTheme = useCallback((nextValue) => {
    setThemeState((prev) => {
      const resolved =
        typeof nextValue === 'function'
          ? normalizeTheme(nextValue(prev))
          : normalizeTheme(nextValue)
      persistTheme(resolved)
      applyDocumentTheme(resolved)
      if (resolved !== prev) {
        syncRef.current?.broadcast(resolved)
      }
      return resolved
    })
  }, [])

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }, [setTheme])

  const value = useMemo(
    () => ({
      theme,
      isDark: theme === 'dark',
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
