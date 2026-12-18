import { useCallback, useEffect, useState } from 'react'
import { extractApiError } from '../services/api'
import { fetchCustomerPortalBundle } from '../services/customerPortalService'

export function useCustomerPortalBundle(fallbackMessage = 'Unable to load customer portal data.') {
  const [bundle, setBundle] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  const refresh = useCallback(() => {
    setErrorMessage('')
    setRefreshTick((t) => t + 1)
  }, [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    fetchCustomerPortalBundle(controller.signal)
      .then((data) => {
        if (!active) return
        setBundle(data)
        setErrorMessage('')
      })
      .catch((error) => {
        if (
          active &&
          error?.name !== 'CanceledError' &&
          error?.name !== 'AbortError'
        ) {
          setErrorMessage(extractApiError(error, fallbackMessage))
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [refreshTick, fallbackMessage])

  return {
    bundle,
    isLoading,
    errorMessage,
    refresh,
  }
}
