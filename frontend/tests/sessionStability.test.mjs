import test from 'node:test'
import assert from 'node:assert/strict'

const sharedSessionMap = new Map()
const sharedLocalMap = new Map()
const sharedStorageListeners = new Set()

function ensureMockBrowserStorage() {
  sharedSessionMap.clear()
  sharedLocalMap.clear()

  if (!globalThis.__mockStorageInstalled) {
    globalThis.__mockStorageInstalled = true
    globalThis.sessionStorage = {
      getItem: (k) => (sharedSessionMap.has(k) ? sharedSessionMap.get(k) : null),
      setItem: (k, v) => sharedSessionMap.set(k, String(v)),
      removeItem: (k) => sharedSessionMap.delete(k),
    }
    globalThis.localStorage = {
      getItem: (k) => (sharedLocalMap.has(k) ? sharedLocalMap.get(k) : null),
      setItem: (k, v) => sharedLocalMap.set(k, String(v)),
      removeItem: (k) => sharedLocalMap.delete(k),
    }
    globalThis.window = {
      location: { origin: 'http://localhost:5173', hostname: 'localhost', port: '5173' },
      addEventListener: (evt, fn) => {
        if (evt === 'storage') sharedStorageListeners.add(fn)
      },
      removeEventListener: (evt, fn) => {
        if (evt === 'storage') sharedStorageListeners.delete(fn)
      },
    }
  }

  return {
    sessionMap: sharedSessionMap,
    localMap: sharedLocalMap,
    dispatchStorageEvent: (key, newValue) => {
      for (const fn of sharedStorageListeners) {
        fn({ key, newValue })
      }
    },
  }
}

function makeFakeJwt(expOffsetSeconds) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(
    JSON.stringify({
      sub: '1',
      exp: Math.floor(Date.now() / 1000) + expOffsetSeconds,
    })
  ).toString('base64url')
  return `${header}.${payload}.sig`
}

test('1. Single-flight refresh deduplicates simultaneous 401 calls and retries all requests once', async () => {
  ensureMockBrowserStorage()
  const { default: api, setAccessToken, markSessionHint, getAccessToken } = await import(
    '../src/services/api.js'
  )

  const oldToken = makeFakeJwt(600)
  const freshToken = makeFakeJwt(900)
  setAccessToken(oldToken)
  markSessionHint(true)

  let refreshCount = 0
  let protectedCallCount = 0

  api.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    if (url.includes('/auth/refresh')) {
      refreshCount += 1
      await new Promise((r) => setTimeout(r, 15))
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { accessToken: freshToken, user: { id: 1, companyId: 10, role: 'Admin' } },
      }
    }

    protectedCallCount += 1
    const authHeader = config.headers?.Authorization || config.headers?.get?.('Authorization')
    if (authHeader === `Bearer ${oldToken}`) {
      const err = new Error('Token expired')
      err.config = config
      err.response = { status: 401, data: { message: 'Invalid or expired access token.' } }
      throw err
    }

    assert.equal(authHeader, `Bearer ${freshToken}`)
    return {
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: { ok: true },
    }
  }

  const results = await Promise.all([
    api.get('/customers'),
    api.get('/loans'),
    api.get('/collections'),
    api.get('/notifications'),
    api.get('/reports/loans'),
  ])

  assert.equal(results.length, 5)
  assert.equal(refreshCount, 1)
  assert.equal(protectedCallCount, 10)
  assert.equal(getAccessToken(), freshToken)
})

test('2. Account switch isolates stale delayed responses and prevents old 401 from logging out newly logged-in user', async () => {
  ensureMockBrowserStorage()
  const {
    default: api,
    setAccessToken,
    getAccessToken,
    markSessionHint,
    hasSessionHint,
    onSessionExpired,
  } = await import('../src/services/api.js')
  const { login, logout } = await import('../src/services/authService.js')
  const { cachedQuery, setCacheScope, buildTenantScopeKey } = await import(
    '../src/utils/queryCache.js'
  )

  const tokenA = makeFakeJwt(900)
  const tokenB = makeFakeJwt(900)
  setAccessToken(tokenA)
  markSessionHint(true)
  setCacheScope('tenant', buildTenantScopeKey({ id: 1, companyId: 10, role: 'Admin' }))

  let refreshTriggeredByOldRequest = false
  let expiredEvents = 0
  const unsub = onSessionExpired(() => {
    expiredEvents += 1
  })

  api.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    if (url.includes('/auth/login')) {
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          accessToken: tokenB,
          user: { id: 2, companyId: 20, role: 'Admin', fullName: 'Admin B' },
        },
      }
    }
    if (url.includes('/auth/logout')) {
      return { status: 200, statusText: 'OK', headers: {}, config, data: { message: 'ok' } }
    }
    if (url.includes('/auth/refresh')) {
      refreshTriggeredByOldRequest = true
      const err = new Error('Old refresh failed')
      err.config = config
      err.response = { status: 401, data: { message: 'Expired' } }
      throw err
    }
    if (url.includes('/slow-old-401')) {
      await new Promise((r) => setTimeout(r, 40))
      const err = new Error('Delayed 401 from Account A')
      err.config = config
      err.response = { status: 401, data: { message: 'Expired token A' } }
      throw err
    }
    if (url.includes('/slow-old-200')) {
      await new Promise((r) => setTimeout(r, 40))
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { companyName: 'OLD_COMPANY_A_DATA' },
      }
    }
    return {
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: { companyName: 'NEW_COMPANY_B_DATA' },
    }
  }

  // Seed Account A cached query & fire slow in-flight requests from Account A
  await cachedQuery({
    namespace: 'tenant',
    key: 'dashboard:overview',
    fetcher: async () => ({ companyName: 'OLD_COMPANY_A_DATA' }),
  })
  const slow401Promise = api.get('/slow-old-401')
  const slow200Promise = api.get('/slow-old-200')

  // Immediately logout Account A and login Account B
  await logout()
  await login({ identifier: 'admin_b', password: 'StrongPassword@123' })

  await assert.rejects(() => slow401Promise, (err) => err?.code === 'ERR_STALE_SESSION' || err?.name === 'CanceledError')
  await assert.rejects(() => slow200Promise, (err) => err?.code === 'ERR_STALE_SESSION' || err?.name === 'CanceledError')

  // Account B session MUST remain healthy & untouched!
  assert.equal(refreshTriggeredByOldRequest, false)
  assert.equal(expiredEvents, 0)
  assert.equal(getAccessToken(), tokenB)
  assert.equal(hasSessionHint(), true)

  // Account B must NEVER receive Account A's cached query data!
  const bData = await cachedQuery({
    namespace: 'tenant',
    key: 'dashboard:overview',
    fetcher: async () => (await api.get('/dashboard/overview')).data,
  })
  assert.equal(bData.companyName, 'NEW_COMPANY_B_DATA')

  unsub()
})

test('3. Proactive wake-up refresh handles expired access token cleanly and prevents infinite loops on outage', async () => {
  ensureMockBrowserStorage()
  const {
    default: api,
    setAccessToken,
    markSessionHint,
    getAccessToken,
    onSessionExpired,
  } = await import('../src/services/api.js')

  const sleptExpiredToken = makeFakeJwt(-7200) // expired 2 hours ago
  const refreshedToken = makeFakeJwt(900)
  setAccessToken(sleptExpiredToken)
  markSessionHint(true)

  let refreshCalls = 0
  let apiCallsWithExpiredToken = 0

  api.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    if (url.includes('/auth/refresh')) {
      refreshCalls += 1
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { accessToken: refreshedToken, user: { id: 1, companyId: 10, role: 'Manager' } },
      }
    }
    const authHeader = config.headers?.Authorization || config.headers?.get?.('Authorization')
    if (authHeader === `Bearer ${sleptExpiredToken}`) {
      apiCallsWithExpiredToken += 1
    }
    assert.equal(authHeader, `Bearer ${refreshedToken}`)
    return { status: 200, statusText: 'OK', headers: {}, config, data: { ok: true } }
  }

  const res = await api.get('/customers')
  assert.equal(res.status, 200)
  assert.equal(refreshCalls, 1)
  assert.equal(apiCallsWithExpiredToken, 0)
  assert.equal(getAccessToken(), refreshedToken)

  // Now simulate refresh token expiry -> rejects once without infinite loop
  let loopRefreshCalls = 0
  let expiredTriggered = 0
  const unsub = onSessionExpired(() => {
    expiredTriggered += 1
  })
  setAccessToken(makeFakeJwt(600))
  api.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    if (url.includes('/auth/refresh')) {
      loopRefreshCalls += 1
      const err = new Error('Refresh expired')
      err.config = config
      err.response = { status: 401, data: { message: 'Refresh session is invalid or expired.' } }
      throw err
    }
    const err = new Error('Access expired')
    err.config = config
    err.response = { status: 401, data: { message: 'Invalid token' } }
    throw err
  }

  await assert.rejects(() => api.get('/loans'))
  assert.equal(loopRefreshCalls, 1)
  assert.equal(expiredTriggered, 1)
  unsub()
})

test('4. Cross-tab LOGOUT synchronization clears stale session and classifies network/availability errors accurately', async () => {
  const envMock = ensureMockBrowserStorage()
  const {
    setAccessToken,
    getAccessToken,
    markSessionHint,
    hasSessionHint,
    subscribeTenantAuthEvents,
    advanceTenantSession,
    clearAccessToken,
  } = await import('../src/services/api.js')
  const { classifyApiError } = await import('../src/utils/sessionRuntime.js')

  const {
    setSuperAdminAccessToken,
    getSuperAdminAccessToken,
    markSuperAdminSessionHint,
    hasSuperAdminSessionHint,
  } = await import('../src/services/superAdminApi.js')

  setAccessToken(makeFakeJwt(600))
  markSessionHint(true)
  setSuperAdminAccessToken(makeFakeJwt(600))
  markSuperAdminSessionHint(true)

  let crossTabLogoutSeen = false
  const unsub = subscribeTenantAuthEvents((evt) => {
    if (evt.type === 'LOGOUT') {
      crossTabLogoutSeen = true
      advanceTenantSession({ abortPending: true })
      clearAccessToken()
      markSessionHint(false)
    }
  })

  envMock.dispatchStorageEvent(
    'lpm_tenant_auth_event',
    JSON.stringify({ type: 'LOGOUT', tabId: 'other-tab-id', ts: Date.now() })
  )

  assert.equal(crossTabLogoutSeen, true)
  assert.equal(getAccessToken(), null)
  assert.equal(hasSessionHint(), false)
  // Super Admin session stays strictly isolated from tenant cross-tab logout!
  assert.ok(getSuperAdminAccessToken())
  assert.equal(hasSuperAdminSessionHint(), true)
  unsub()

  // Network/timeout/5xx error messages must never blame credentials
  const networkMsg = classifyApiError(
    { code: 'ERR_NETWORK' },
    'Unable to sign in right now. Please try again.'
  )
  assert.doesNotMatch(networkMsg, /Invalid.*password|credentials/i)
  assert.match(networkMsg, /Unable to reach the server|connection/i)

  const timeoutMsg = classifyApiError(
    { code: 'ECONNABORTED' },
    'Unable to sign in right now. Please try again.'
  )
  assert.doesNotMatch(timeoutMsg, /Invalid.*password|credentials/i)
  assert.match(timeoutMsg, /timed out/i)

  const outageMsg = classifyApiError(
    { response: { status: 503, data: {} } },
    'Unable to sign in right now. Please try again.'
  )
  assert.doesNotMatch(outageMsg, /Invalid.*password|credentials/i)
  assert.match(outageMsg, /temporarily unavailable/i)

  const badCredsMsg = classifyApiError(
    { response: { status: 401, data: { message: 'Invalid username/mobile number or password.' } } },
    'Unable to sign in right now.'
  )
  assert.equal(badCredsMsg, 'Invalid username/mobile number or password.')
})
