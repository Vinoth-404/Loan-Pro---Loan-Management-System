function createFallbackId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function getTabId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // Ignore crypto access issues
  }
  return createFallbackId()
}

export function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    let jsonStr
    if (typeof atob === 'function') {
      jsonStr = atob(padded)
    } else if (typeof Buffer !== 'undefined') {
      jsonStr = Buffer.from(padded, 'base64').toString('utf8')
    } else {
      return null
    }
    return JSON.parse(jsonStr)
  } catch {
    return null
  }
}

export function isJwtExpiringSoon(token, bufferSeconds = 45) {
  const payload = decodeJwtPayload(token)
  if (!payload || typeof payload.exp !== 'number') return false
  return payload.exp * 1000 - Date.now() <= bufferSeconds * 1000
}

export function isStaleSessionError(error) {
  return Boolean(error?.__isStaleSession || error?.code === 'ERR_STALE_SESSION')
}

export function createStaleSessionError() {
  const err = new Error('Session changed while request was in flight.')
  err.name = 'CanceledError'
  err.code = 'ERR_STALE_SESSION'
  err.__isStaleSession = true
  return err
}

export function isTransientSessionError(error) {
  if (!error) return false
  if (isStaleSessionError(error) || error.name === 'CanceledError' || error.name === 'AbortError') {
    return false
  }
  if (!error.response) return true
  const status = error.response.status
  return status >= 500 || status === 429
}

export function classifyApiError(
  error,
  fallbackMessage = 'Something went wrong. Please try again.'
) {
  if (isStaleSessionError(error)) {
    return 'Session updated. Please retry if needed.'
  }

  const status = error?.response?.status
  const serverMessage = error?.response?.data?.message

  if (status === 429) {
    return serverMessage || 'Too many requests. Please wait a moment and try again.'
  }

  if (status >= 500) {
    return serverMessage || 'Server is temporarily unavailable. Please try again shortly.'
  }

  if (serverMessage) {
    return serverMessage
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'No internet connection. Please check your network and try again.'
  }

  if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
    return 'Request timed out while waiting for the server. Please try again.'
  }

  if (error?.code === 'ERR_NETWORK' || !error?.response) {
    return 'Unable to reach the server. Check your internet connection or try again shortly.'
  }

  return fallbackMessage
}

export function combineAbortSignals(signalA, signalB) {
  if (!signalA) return signalB
  if (!signalB) return signalA
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([signalA, signalB])
  }
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signalA.aborted || signalB.aborted) {
    controller.abort()
    return controller.signal
  }
  signalA.addEventListener('abort', onAbort, { once: true })
  signalB.addEventListener('abort', onAbort, { once: true })
  return controller.signal
}

export function createSessionCoordinator({
  hintKey,
  syncStorageKey,
  broadcastChannelName,
  eventStorageKey,
  lockName,
}) {
  const tabId = getTabId()
  let accessToken = null
  let sessionEpoch = 0
  let abortController = new AbortController()
  let refreshPromise = null
  let lastTransientFailureAt = 0

  const expiredListeners = new Set()
  const crossTabListeners = new Set()

  let bc = null
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(broadcastChannelName)
      if (typeof bc.unref === 'function') {
        bc.unref()
      }
      bc.onmessage = (event) => {
        const msg = event?.data
        if (!msg || msg.tabId === tabId) return
        for (const listener of crossTabListeners) {
          try {
            listener(msg)
          } catch {
            // Ignore subscriber errors
          }
        }
      }
    } catch {
      bc = null
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (event.key !== eventStorageKey || !event.newValue) return
      try {
        const msg = JSON.parse(event.newValue)
        if (!msg || msg.tabId === tabId) return
        for (const listener of crossTabListeners) {
          try {
            listener(msg)
          } catch {
            // Ignore subscriber errors
          }
        }
      } catch {
        // Ignore malformed storage events
      }
    })
  }

  function markHint(active) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (active) sessionStorage.setItem(hintKey, '1')
        else sessionStorage.removeItem(hintKey)
      }
    } catch {
      // Ignore storage access errors
    }

    try {
      if (typeof localStorage !== 'undefined') {
        if (active) localStorage.setItem(syncStorageKey, '1')
        else localStorage.removeItem(syncStorageKey)
      }
    } catch {
      // Ignore storage access errors
    }
  }

  function hasHint() {
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(hintKey) === '1') {
        return true
      }
    } catch {
      // Ignore storage access errors
    }
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem(syncStorageKey) === '1') {
        return true
      }
    } catch {
      // Ignore storage access errors
    }
    return false
  }

  function broadcastEvent(type, payload = null) {
    const msg = {
      type,
      payload,
      tabId,
      ts: Date.now(),
    }
    try {
      bc?.postMessage(msg)
    } catch {
      // Ignore BroadcastChannel errors
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(eventStorageKey, JSON.stringify(msg))
      }
    } catch {
      // Ignore localStorage quota/private mode errors
    }
  }

  function subscribeCrossTabEvents(listener) {
    crossTabListeners.add(listener)
    return () => crossTabListeners.delete(listener)
  }

  function onExpired(listener) {
    expiredListeners.add(listener)
    return () => expiredListeners.delete(listener)
  }

  function advanceSession({ abortPending = true } = {}) {
    sessionEpoch += 1
    refreshPromise = null
    lastTransientFailureAt = 0
    if (abortPending) {
      const prevController = abortController
      abortController = new AbortController()
      try {
        prevController.abort()
      } catch {
        // Ignore abort errors
      }
    }
    return sessionEpoch
  }

  function notifyExpired(reason = 'expired') {
    accessToken = null
    markHint(false)
    advanceSession({ abortPending: true })
    for (const listener of expiredListeners) {
      try {
        listener(reason)
      } catch {
        // Ignore listener errors
      }
    }
  }

  async function runWithCrossTabLock(task) {
    if (typeof navigator !== 'undefined' && navigator?.locks?.request) {
      return navigator.locks.request(lockName, async () => task())
    }
    return task()
  }

  async function executeSingleFlightRefresh(refreshFn, { bypassCooldown = false } = {}) {
    if (refreshPromise) {
      return refreshPromise
    }

    const now = Date.now()
    if (!bypassCooldown && now - lastTransientFailureAt < 2000) {
      const err = new Error('Server is temporarily unavailable. Please try again shortly.')
      err.code = 'ERR_NETWORK'
      return Promise.reject(err)
    }

    const startedEpoch = sessionEpoch
    refreshPromise = runWithCrossTabLock(async () => {
      if (sessionEpoch !== startedEpoch) {
        throw createStaleSessionError()
      }
      return refreshFn()
    })
      .then((data) => {
        if (sessionEpoch !== startedEpoch) {
          throw createStaleSessionError()
        }
        lastTransientFailureAt = 0
        accessToken = data?.accessToken || null
        if (accessToken) {
          markHint(true)
        }
        return data
      })
      .catch((error) => {
        if (isStaleSessionError(error) || sessionEpoch !== startedEpoch) {
          throw createStaleSessionError()
        }
        const status = error?.response?.status
        if (status === 401 || status === 403) {
          notifyExpired(status === 403 ? 'restricted' : 'expired')
        } else {
          lastTransientFailureAt = Date.now()
        }
        throw error
      })
      .finally(() => {
        refreshPromise = null
      })

    return refreshPromise
  }

  return {
    tabId,
    getToken: () => accessToken,
    setToken: (token) => {
      accessToken = token || null
    },
    clearToken: () => {
      accessToken = null
    },
    getEpoch: () => sessionEpoch,
    getAbortSignal: () => abortController.signal,
    advanceSession,
    markHint,
    hasHint,
    onExpired,
    notifyExpired,
    broadcastEvent,
    subscribeCrossTabEvents,
    executeSingleFlightRefresh,
  }
}
