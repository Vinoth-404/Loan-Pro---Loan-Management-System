const DEFAULT_STALE_TIME_MS = 15_000

const namespaces = {
  tenant: {
    scopeKey: null,
    entries: new Map(),
    inFlight: new Map(),
  },
  platform: {
    scopeKey: null,
    entries: new Map(),
    inFlight: new Map(),
  },
}

function getNs(namespace) {
  return namespaces[namespace] || namespaces.tenant
}

export function buildTenantScopeKey(user) {
  if (!user || !user.id) return null
  const companyId = user.companyId ? String(user.companyId) : '0'
  return `u:${user.id}:c:${companyId}:r:${user.role || ''}`
}

export function buildPlatformScopeKey(superAdmin) {
  if (!superAdmin || !superAdmin.id) return null
  return `sa:${superAdmin.id}:u:${superAdmin.username || ''}`
}

export function clearCacheNamespace(namespace) {
  const ns = getNs(namespace)
  ns.entries.clear()
  ns.inFlight.clear()
}

export function setCacheScope(namespace, nextScopeKey) {
  const ns = getNs(namespace)
  const normalized = nextScopeKey || null
  if (ns.scopeKey !== normalized) {
    ns.entries.clear()
    ns.inFlight.clear()
    ns.scopeKey = normalized
  }
}

export function stableSerializeParams(params = {}) {
  if (!params || typeof params !== 'object') return ''
  const keys = Object.keys(params).filter(
    (k) => params[k] !== undefined && params[k] !== null && params[k] !== '' && k !== '_ts'
  )
  keys.sort()
  return keys.map((k) => `${k}=${String(params[k])}`).join('&')
}

export function buildCacheKey(prefix, params) {
  const qs = stableSerializeParams(params)
  return qs ? `${prefix}?${qs}` : prefix
}

export function invalidateCachePrefixes(namespace, prefixes = []) {
  const ns = getNs(namespace)
  const list = Array.isArray(prefixes) ? prefixes : [prefixes]
  const matchesPrefix = (key) =>
    list.some(
      (p) =>
        key === p ||
        key.startsWith(`${p}:`) ||
        key.startsWith(`${p}?`) ||
        key.startsWith(`${p}/`)
    )

  for (const key of Array.from(ns.entries.keys())) {
    if (matchesPrefix(key)) {
      ns.entries.delete(key)
    }
  }
  for (const key of Array.from(ns.inFlight.keys())) {
    if (matchesPrefix(key)) {
      ns.inFlight.delete(key)
    }
  }
}

function makeAbortError() {
  const err = new Error('canceled')
  err.name = 'CanceledError'
  err.code = 'ERR_CANCELED'
  return err
}

function raceWithSignal(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) {
    return Promise.reject(makeAbortError())
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(makeAbortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort)
        resolve(val)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      },
    )
  })
}

export function cachedQuery({
  namespace = 'tenant',
  key,
  staleTimeMs = DEFAULT_STALE_TIME_MS,
  forceRefresh = false,
  signal,
  fetcher,
}) {
  if (signal?.aborted) {
    return Promise.reject(makeAbortError())
  }

  const ns = getNs(namespace)
  const now = Date.now()
  const existing = ns.entries.get(key)

  if (!forceRefresh && existing && now - existing.updatedAt < staleTimeMs) {
    return Promise.resolve(existing.data)
  }

  const activeScope = ns.scopeKey
  let inflightPromise = ns.inFlight.get(key)

  if (!inflightPromise || forceRefresh) {
    inflightPromise = Promise.resolve()
      .then(() => fetcher())
      .then((data) => {
        if (ns.scopeKey === activeScope) {
          ns.entries.set(key, {
            data,
            updatedAt: Date.now(),
          })
        }
        return data
      })
      .finally(() => {
        if (ns.inFlight.get(key) === inflightPromise) {
          ns.inFlight.delete(key)
        }
      })
    ns.inFlight.set(key, inflightPromise)
  }

  return raceWithSignal(inflightPromise, signal)
}
