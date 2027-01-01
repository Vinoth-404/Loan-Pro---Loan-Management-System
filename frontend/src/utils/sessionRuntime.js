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

export function getJwtExpiryMs(token) {
  const payload = decodeJwtPayload(token)
  if (!payload || typeof payload.exp !== 'number') return null
  return payload.exp * 1000
}

export function getJwtIssuedAtMs(token) {
  const payload = decodeJwtPayload(token)
  if (!payload || typeof payload.iat !== 'number') return null
  return payload.iat * 1000
}

export function isJwtExpiringSoon(token, bufferSeconds = 45) {
  const expMs = getJwtExpiryMs(token)
  if (expMs === null) return false
  if (bufferSeconds <= 0) {
    return expMs - Date.now() <= 0
  }
  const iatMs = getJwtIssuedAtMs(token)
  let effectiveBufferMs = bufferSeconds * 1000
  if (iatMs !== null && expMs > iatMs) {
    const ttlMs = expMs - iatMs
    // Avoid immediate re-refresh loops for short-lived tokens (e.g., <= 120s in tests)
    if (ttlMs < effectiveBufferMs * 2) {
      effectiveBufferMs = Math.max(1000, Math.floor(ttlMs * 0.25))
    }
  }
  return expMs - Date.now() <= effectiveBufferMs
}

export function getProactiveRefreshDelayMs(token, leadSeconds = 60) {
  const expMs = getJwtExpiryMs(token)
  if (expMs === null) return null
  const iatMs = getJwtIssuedAtMs(token)
  const ttlMs =
    iatMs !== null && expMs > iatMs ? expMs - iatMs : 15 * 60 * 1000
  const leadMs = Math.min(
    leadSeconds * 1000,
    Math.max(2000, Math.floor(ttlMs * 0.2))
  )
  // Clamp timeout to <= 6 hours to prevent 32-bit timer overflow
  return Math.min(6 * 60 * 60 * 1000, Math.max(0, expMs - Date.now() - leadMs))
}

export function executeWakeSessionCheck({
  isOnline = typeof navigator === 'undefined' || navigator.onLine !== false,
  hasActiveUser = false,
  getToken,
  onOffline,
  refreshNow,
  scheduleNext,
  canRestore = false,
  restoreSession,
  leadSeconds = 65,
}) {
  if (!isOnline) {
    if (hasActiveUser) {
      onOffline?.()
    }
    return 'offline'
  }
  if (hasActiveUser) {
    const token = getToken?.()
    if (!token || isJwtExpiringSoon(token, leadSeconds)) {
      refreshNow?.()
      return 'refreshing'
    }
    scheduleNext?.()
    return 'rescheduled'
  }
  if (canRestore) {
    restoreSession?.()
    return 'restoring'
  }
  return 'noop'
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

  if (
    error?.code === 'ECONNABORTED' ||
    error?.code === 'ETIMEDOUT' ||
    /timeout/i.test(String(error?.message || ''))
  ) {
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
  resolveScope = null,
}) {
  const tabId = getTabId()
  const metaStorageKey = `${syncStorageKey}_meta`
  const leaseStorageKey = `${lockName}_lease`
  let accessToken = null
  let sessionEpoch = 0
  let sessionScope = null
  let latestSyncedUser = null
  let abortController = new AbortController()
  let refreshPromise = null
  let lastTransientFailureAt = 0

  const expiredListeners = new Set()
  const crossTabListeners = new Set()
  const tokenListeners = new Set()

  function readSharedMeta() {
    try {
      if (typeof localStorage === 'undefined') return null
      const raw = localStorage.getItem(metaStorageKey)
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  }

  function writeSharedMeta(meta) {
    try {
      if (typeof localStorage === 'undefined') return
      if (meta) {
        localStorage.setItem(metaStorageKey, JSON.stringify(meta))
      } else {
        localStorage.removeItem(metaStorageKey)
      }
    } catch {
      // Ignore storage quota/private mode errors
    }
  }

  function notifyTokenListeners(payload) {
    for (const listener of tokenListeners) {
      try {
        listener(payload)
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  function handleIncomingCrossTabMessage(msg) {
    if (!msg || msg.tabId === tabId) return

    if (msg.type === 'SESSION_EXPIRED') {
      if (
        (msg.scope && sessionScope && msg.scope === sessionScope) ||
        (!msg.scope && !sessionScope)
      ) {
        notifyExpired(msg.payload?.reason || 'expired', { broadcast: false })
      }
      return
    }

    if (msg.type === 'REFRESHED' && msg.accessToken) {
      // Strictly isolate sessions: adopt refreshed token ONLY for the exact same active session scope
      if (sessionScope && msg.scope && msg.scope === sessionScope) {
        accessToken = msg.accessToken
        if (msg.user) {
          latestSyncedUser = msg.user
        }
        lastTransientFailureAt = 0
        markHint(true)
        notifyTokenListeners({
          accessToken,
          user: msg.user || null,
          fromCrossTabSync: true,
        })
      }
    }

    for (const listener of crossTabListeners) {
      try {
        listener(msg)
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  let bc = null
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(broadcastChannelName)
      if (typeof bc.unref === 'function') {
        bc.unref()
      }
      bc.onmessage = (event) => {
        handleIncomingCrossTabMessage(event?.data)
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
        handleIncomingCrossTabMessage(msg)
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

  function broadcastEvent(type, payload = null, { storagePersist = true, extra = null } = {}) {
    const msg = {
      type,
      payload,
      ...(extra || {}),
      tabId,
      ts: Date.now(),
    }
    try {
      bc?.postMessage(msg)
    } catch {
      // Ignore BroadcastChannel errors
    }
    if (storagePersist) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(eventStorageKey, JSON.stringify(msg))
        }
      } catch {
        // Ignore localStorage quota/private mode errors
      }
    }
  }

  function subscribeCrossTabEvents(listener) {
    crossTabListeners.add(listener)
    return () => crossTabListeners.delete(listener)
  }

  function onTokenUpdated(listener) {
    tokenListeners.add(listener)
    return () => tokenListeners.delete(listener)
  }

  function onExpired(listener) {
    expiredListeners.add(listener)
    return () => expiredListeners.delete(listener)
  }

  function advanceSession({ abortPending = true } = {}) {
    sessionEpoch += 1
    refreshPromise = null
    lastTransientFailureAt = 0
    latestSyncedUser = null
    sessionScope = null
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

  function notifyExpired(reason = 'expired', { broadcast = true } = {}) {
    const expiredScope = sessionScope
    accessToken = null
    sessionScope = null
    latestSyncedUser = null
    markHint(false)
    writeSharedMeta(null)
    advanceSession({ abortPending: true })
    if (broadcast) {
      broadcastEvent(
        'SESSION_EXPIRED',
        { reason },
        { storagePersist: true, extra: { scope: expiredScope } }
      )
    }
    for (const listener of expiredListeners) {
      try {
        listener(reason)
      } catch {
        // Ignore listener errors
      }
    }
  }

  async function runWithLocalStorageLease(task) {
    if (typeof localStorage === 'undefined') {
      return task()
    }
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      try {
        const raw = localStorage.getItem(leaseStorageKey)
        const current = raw ? JSON.parse(raw) : null
        if (!current || current.expiresAt <= Date.now() || current.owner === tabId) {
          localStorage.setItem(
            leaseStorageKey,
            JSON.stringify({ owner: tabId, expiresAt: Date.now() + 8000 })
          )
          break
        }
      } catch {
        break
      }
      await new Promise((r) => setTimeout(r, 40))
    }
    try {
      return await task()
    } finally {
      try {
        const raw = localStorage.getItem(leaseStorageKey)
        const current = raw ? JSON.parse(raw) : null
        if (current?.owner === tabId) {
          localStorage.removeItem(leaseStorageKey)
        }
      } catch {
        // Ignore storage errors
      }
    }
  }

  async function runWithCrossTabLock(task) {
    if (typeof navigator !== 'undefined' && navigator?.locks?.request) {
      return navigator.locks.request(lockName, async () => task())
    }
    return runWithLocalStorageLease(task)
  }

  async function executeSingleFlightRefresh(
    refreshFn,
    { bypassCooldown = false, forceRefresh = false } = {}
  ) {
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
    const tokenAtStart = accessToken

    refreshPromise = runWithCrossTabLock(async () => {
      if (sessionEpoch !== startedEpoch) {
        throw createStaleSessionError()
      }

      // If another tab just refreshed this exact session while we waited for the lock, adopt its fresh token
      if (
        !forceRefresh &&
        accessToken &&
        accessToken !== tokenAtStart &&
        !isJwtExpiringSoon(accessToken, 30)
      ) {
        return {
          accessToken,
          user: latestSyncedUser,
          fromCrossTabSync: true,
        }
      }

      const data = await refreshFn()
      if (sessionEpoch !== startedEpoch) {
        throw createStaleSessionError()
      }

      lastTransientFailureAt = 0
      accessToken = data?.accessToken || null
      if (data?.user) {
        latestSyncedUser = data.user
        if (typeof resolveScope === 'function') {
          sessionScope = resolveScope(data.user) || sessionScope
        }
      }

      if (accessToken) {
        markHint(true)
        writeSharedMeta({
          scope: sessionScope,
          expMs: getJwtExpiryMs(accessToken),
          refreshedAt: Date.now(),
          tabId,
        })
        // Share refreshed token purely in-memory via BroadcastChannel (never persist JWT to localStorage)
        broadcastEvent('REFRESHED', null, {
          storagePersist: false,
          extra: {
            accessToken,
            user: data?.user || null,
            scope: sessionScope,
            expiresIn: data?.expiresIn || null,
          },
        })
        notifyTokenListeners({
          accessToken,
          user: data?.user || null,
          fromCrossTabSync: false,
        })
      }

      return data
    })
      .catch((error) => {
        if (isStaleSessionError(error) || sessionEpoch !== startedEpoch) {
          throw createStaleSessionError()
        }
        const status = error?.response?.status
        if (status === 401 || status === 403) {
          const sharedMeta = readSharedMeta()
          const recentlyRefreshedBySibling =
            status === 401 &&
            sharedMeta &&
            sharedMeta.tabId !== tabId &&
            sessionScope &&
            sharedMeta.scope === sessionScope &&
            Date.now() - Number(sharedMeta.refreshedAt || 0) < 3000 &&
            accessToken &&
            !isJwtExpiringSoon(accessToken, 30)

          if (recentlyRefreshedBySibling) {
            return {
              accessToken,
              user: latestSyncedUser,
              fromCrossTabSync: true,
            }
          }
          notifyExpired(status === 403 ? 'restricted' : 'expired', {
            broadcast: true,
          })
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
      if (accessToken) {
        notifyTokenListeners({
          accessToken,
          user: latestSyncedUser,
          fromCrossTabSync: false,
        })
      }
    },
    clearToken: () => {
      accessToken = null
    },
    setScope: (scopeOrUser) => {
      if (scopeOrUser && typeof scopeOrUser === 'object') {
        latestSyncedUser = scopeOrUser
        sessionScope =
          typeof resolveScope === 'function' ? resolveScope(scopeOrUser) : null
      } else {
        sessionScope = scopeOrUser || null
      }
    },
    getScope: () => sessionScope,
    getEpoch: () => sessionEpoch,
    getAbortSignal: () => abortController.signal,
    advanceSession,
    markHint,
    hasHint,
    onExpired,
    onTokenUpdated,
    notifyExpired,
    broadcastEvent,
    subscribeCrossTabEvents,
    executeSingleFlightRefresh,
  }
}
