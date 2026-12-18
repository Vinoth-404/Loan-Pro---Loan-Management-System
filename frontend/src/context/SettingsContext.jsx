import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import {
  DEFAULT_RUNTIME_PREFERENCES,
  SettingsContext,
} from '../hooks/useSettings'
import { getRuntimePreferences } from '../services/settingsService'
import { applyRuntimeBusinessSettings } from '../utils/loanFormat'

export function SettingsProvider({ children }) {
  const { user, isAuthReady } = useAuth()
  const [preferences, setPreferences] = useState(DEFAULT_RUNTIME_PREFERENCES)

  const applyPreferences = useCallback((nextPartial) => {
    setPreferences((prev) => {
      const merged = { ...prev, ...nextPartial }
      applyRuntimeBusinessSettings(merged)
      return merged
    })
  }, [])

  const refreshPreferences = useCallback(async (signal) => {
    const data = await getRuntimePreferences(signal)
    const next = {
      companyName: data.companyName || DEFAULT_RUNTIME_PREFERENCES.companyName,
      companyMobileNumber: data.companyMobileNumber || '',
      companyEmail: data.companyEmail || '',
      companyAddress: data.companyAddress || '',
      currency: data.currency || DEFAULT_RUNTIME_PREFERENCES.currency,
      dateFormat: data.dateFormat || DEFAULT_RUNTIME_PREFERENCES.dateFormat,
      financialYear:
        data.financialYear || DEFAULT_RUNTIME_PREFERENCES.financialYear,
    }
    applyRuntimeBusinessSettings(next)
    setPreferences(next)
    return next
  }, [])

  useEffect(() => {
    if (!isAuthReady) return undefined
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (!active) return null
        if (!user) {
          applyRuntimeBusinessSettings(DEFAULT_RUNTIME_PREFERENCES)
          setPreferences(DEFAULT_RUNTIME_PREFERENCES)
          return null
        }
        return refreshPreferences(controller.signal)
      })
      .catch(() => {
        if (active) {
          applyRuntimeBusinessSettings(DEFAULT_RUNTIME_PREFERENCES)
        }
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [user, isAuthReady, refreshPreferences])

  return (
    <SettingsContext.Provider
      value={{
        preferences,
        refreshPreferences,
        applyPreferences,
      }}
    >
      {children}
    </SettingsContext.Provider>
  )
}
