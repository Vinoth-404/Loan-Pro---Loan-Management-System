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

test('5. Proactive refresh delay calculation & pre-expiry automatic refresh work for standard and short TTL tokens', async () => {
  ensureMockBrowserStorage()
  const { getProactiveRefreshDelayMs, isJwtExpiringSoon } = await import(
    '../src/utils/sessionRuntime.js'
  )

  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const nowSec = Math.floor(Date.now() / 1000)

  // Standard 15m (900s) token issued now -> triggers ~60s before exp (~840s remaining)
  const stdToken = `${header}.${Buffer.from(
    JSON.stringify({ sub: '1', iat: nowSec, exp: nowSec + 900 })
  ).toString('base64url')}.sig`
  const stdDelay = getProactiveRefreshDelayMs(stdToken, 60)
  assert.ok(stdDelay > 800_000 && stdDelay <= 845_000)
  assert.equal(isJwtExpiringSoon(stdToken, 45), false)

  // Near-expiry token (30s remaining out of 900s) -> immediate trigger (0ms) and flagged expiring soon
  const nearExpToken = `${header}.${Buffer.from(
    JSON.stringify({ sub: '1', iat: nowSec - 870, exp: nowSec + 30 })
  ).toString('base64url')}.sig`
  assert.equal(getProactiveRefreshDelayMs(nearExpToken, 60), 0)
  assert.equal(isJwtExpiringSoon(nearExpToken, 45), true)

  // Short-lived 20s token -> does NOT trigger immediately on creation
  const shortToken = `${header}.${Buffer.from(
    JSON.stringify({ sub: '1', iat: nowSec, exp: nowSec + 20 })
  ).toString('base64url')}.sig`
  assert.equal(isJwtExpiringSoon(shortToken, 45), false)
  assert.ok(getProactiveRefreshDelayMs(shortToken, 60) >= 12_000)

  // Already-expired token -> buffer 0 catches immediately
  const expiredToken = `${header}.${Buffer.from(
    JSON.stringify({ sub: '1', iat: nowSec - 1000, exp: nowSec - 100 })
  ).toString('base64url')}.sig`
  assert.equal(isJwtExpiringSoon(expiredToken, 0), true)
  assert.equal(getProactiveRefreshDelayMs(expiredToken, 60), 0)
})

test('6. Multi-tab coordinators synchronize REFRESHED tokens for the same scope and isolate different accounts', async () => {
  ensureMockBrowserStorage()
  const { createSessionCoordinator } = await import('../src/utils/sessionRuntime.js')

  const originalBC = globalThis.BroadcastChannel
  const channelsByName = new Map()

  class MockBroadcastChannel {
    constructor(name) {
      this.name = name
      this.onmessage = null
      if (!channelsByName.has(name)) {
        channelsByName.set(name, new Set())
      }
      channelsByName.get(name).add(this)
    }
    postMessage(data) {
      for (const peer of channelsByName.get(this.name) || []) {
        if (peer !== this && typeof peer.onmessage === 'function') {
          peer.onmessage({ data })
        }
      }
    }
    close() {
      channelsByName.get(this.name)?.delete(this)
    }
  }
  globalThis.BroadcastChannel = MockBroadcastChannel

  try {
    const cfg = {
      hintKey: 'test_multi_hint',
      syncStorageKey: 'test_multi_sync',
      broadcastChannelName: 'test_multi_bc',
      eventStorageKey: 'test_multi_evt',
      lockName: 'test_multi_lock',
      resolveScope: (u) => (u ? `tenant:${u.companyId}:${u.id}:${u.role}` : null),
    }

    const tabA = createSessionCoordinator(cfg)
    const tabB = createSessionCoordinator(cfg)
    const tabOtherUser = createSessionCoordinator(cfg)

    const userA = { id: 1, companyId: 10, role: 'Admin' }
    const userB = { id: 2, companyId: 20, role: 'Admin' }

    const initialTokenA = makeFakeJwt(10)
    const freshTokenA = makeFakeJwt(900)
    const initialTokenOther = makeFakeJwt(600)

    tabA.setScope(userA)
    tabA.setToken(initialTokenA)
    tabB.setScope(userA)
    tabB.setToken(initialTokenA)
    tabOtherUser.setScope(userB)
    tabOtherUser.setToken(initialTokenOther)

    let tabBReceivedUpdate = 0
    let otherReceivedUpdate = 0
    tabB.onTokenUpdated(({ accessToken }) => {
      if (accessToken === freshTokenA) tabBReceivedUpdate += 1
    })
    tabOtherUser.onTokenUpdated(() => {
      otherReceivedUpdate += 1
    })

    // Tab A executes single-flight refresh -> broadcasts freshTokenA to Tab B
    let backendRefreshCalls = 0
    await tabA.executeSingleFlightRefresh(async () => {
      backendRefreshCalls += 1
      return { accessToken: freshTokenA, user: userA }
    })

    assert.equal(backendRefreshCalls, 1)
    assert.equal(tabA.getToken(), freshTokenA)
    assert.equal(tabB.getToken(), freshTokenA)
    assert.equal(tabBReceivedUpdate, 1)

    // Different account in another tab MUST keep its own isolated token!
    assert.equal(tabOtherUser.getToken(), initialTokenOther)
    assert.equal(otherReceivedUpdate, 0)

    // Cross-tab SESSION_EXPIRED from Tab A clears Tab B but leaves userB untouched
    let tabBExpired = 0
    let otherExpired = 0
    tabB.onExpired(() => {
      tabBExpired += 1
    })
    tabOtherUser.onExpired(() => {
      otherExpired += 1
    })

    await assert.rejects(() =>
      tabA.executeSingleFlightRefresh(async () => {
        const err = new Error('Revoked')
        err.response = { status: 401, data: { message: 'Revoked' } }
        throw err
      })
    )
    assert.equal(tabBExpired, 1)
    assert.equal(tabB.getToken(), null)
    assert.equal(otherExpired, 0)
    assert.equal(tabOtherUser.getToken(), initialTokenOther)
  } finally {
    globalThis.BroadcastChannel = originalBC
  }
})

test('7. Temporary network failure preserves session state and next interaction recovers cleanly without logout', async () => {
  ensureMockBrowserStorage()
  const {
    default: api,
    setAccessToken,
    getAccessToken,
    markSessionHint,
    hasSessionHint,
    onSessionExpired,
    ensureFreshAccessToken,
  } = await import('../src/services/api.js')

  const expiredAccess = makeFakeJwt(-120)
  const recoveredAccess = makeFakeJwt(900)
  setAccessToken(expiredAccess)
  markSessionHint(true)

  let expiredEvents = 0
  const unsub = onSessionExpired(() => {
    expiredEvents += 1
  })

  // Phase 1: Wake/pre-refresh while backend is temporarily unreachable
  api.defaults.adapter = async () => {
    const netErr = new Error('Network down')
    netErr.code = 'ERR_NETWORK'
    throw netErr
  }

  await assert.rejects(() => ensureFreshAccessToken(), (err) => err?.code === 'ERR_NETWORK')
  // Session MUST stay preserved (never cleared or notified as expired!)
  assert.equal(expiredEvents, 0)
  assert.equal(hasSessionHint(), true)
  assert.equal(getAccessToken(), expiredAccess)

  // Requests with an already-expired token during offline fail cleanly without sending doomed JWT
  let sentRequestsDuringOutage = 0
  api.defaults.adapter = async () => {
    sentRequestsDuringOutage += 1
    const netErr = new Error('Network down')
    netErr.code = 'ERR_NETWORK'
    throw netErr
  }
  await assert.rejects(() => api.get('/customers'), (err) => err?.code === 'ERR_NETWORK')
  // Refresh failed before request ran, so protected endpoint wasn't spammed
  assert.equal(sentRequestsDuringOutage, 1)
  assert.equal(expiredEvents, 0)

  // Phase 2: Connectivity returns immediately (<2s cooldown would have blocked old code!) -> MUST recover
  let recoverRefreshCalls = 0
  api.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    if (url.includes('/auth/refresh')) {
      recoverRefreshCalls += 1
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { accessToken: recoveredAccess, user: { id: 1, companyId: 10, role: 'Collector' } },
      }
    }
    return { status: 200, statusText: 'OK', headers: {}, config, data: { ok: true } }
  }

  const okRes = await api.get('/customers')
  assert.equal(okRes.status, 200)
  assert.equal(recoverRefreshCalls, 1)
  assert.equal(getAccessToken(), recoveredAccess)
  assert.equal(expiredEvents, 0)
  unsub()
})

test('8. Super Admin client supports idle expired-token recovery and strict single retry', async () => {
  ensureMockBrowserStorage()
  const {
    default: superAdminApi,
    setSuperAdminAccessToken,
    getSuperAdminAccessToken,
    markSuperAdminSessionHint,
  } = await import('../src/services/superAdminApi.js')

  const staleSaToken = makeFakeJwt(-600)
  const freshSaToken = makeFakeJwt(900)
  setSuperAdminAccessToken(staleSaToken)
  markSuperAdminSessionHint(true)

  let saRefreshCount = 0
  superAdminApi.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    if (url.includes('/super-admin/auth/refresh')) {
      saRefreshCount += 1
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          accessToken: freshSaToken,
          user: { id: 9, role: 'Super Admin', scope: 'platform' },
        },
      }
    }
    const authHeader = config.headers?.Authorization || config.headers?.get?.('Authorization')
    assert.equal(authHeader, `Bearer ${freshSaToken}`)
    return { status: 200, statusText: 'OK', headers: {}, config, data: { companies: [] } }
  }

  const res = await superAdminApi.get('/super-admin/companies')
  assert.equal(res.status, 200)
  assert.equal(saRefreshCount, 1)
  assert.equal(getSuperAdminAccessToken(), freshSaToken)
})

test('9. M1: Unscoped SESSION_EXPIRED does not expire authenticated tabs while preserving matching-scope and channel isolation', async () => {
  ensureMockBrowserStorage()
  const { createSessionCoordinator } = await import('../src/utils/sessionRuntime.js')

  const originalBC = globalThis.BroadcastChannel
  const channelsByName = new Map()
  class MockBroadcastChannel {
    constructor(name) {
      this.name = name
      this.onmessage = null
      if (!channelsByName.has(name)) channelsByName.set(name, new Set())
      channelsByName.get(name).add(this)
    }
    postMessage(data) {
      for (const peer of channelsByName.get(this.name) || []) {
        if (peer !== this && typeof peer.onmessage === 'function') {
          peer.onmessage({ data })
        }
      }
    }
    close() {
      channelsByName.get(this.name)?.delete(this)
    }
  }
  globalThis.BroadcastChannel = MockBroadcastChannel

  try {
    const tenantCfg = {
      hintKey: 'm1_t_hint',
      syncStorageKey: 'm1_t_sync',
      broadcastChannelName: 'm1_t_bc',
      eventStorageKey: 'm1_t_evt',
      lockName: 'm1_t_lock',
      resolveScope: (u) => (u ? `tenant:${u.companyId}:${u.id}:${u.role}` : null),
    }
    const saCfg = {
      hintKey: 'm1_sa_hint',
      syncStorageKey: 'm1_sa_sync',
      broadcastChannelName: 'm1_sa_bc',
      eventStorageKey: 'm1_sa_evt',
      lockName: 'm1_sa_lock',
      resolveScope: (u) => (u ? `platform:${u.id}` : null),
    }

    const tabNullInit = createSessionCoordinator(tenantCfg)
    const tabAuthedA = createSessionCoordinator(tenantCfg)
    const tabAuthedA2 = createSessionCoordinator(tenantCfg)
    const tabAuthedB = createSessionCoordinator(tenantCfg)
    const tabUnscopedSibling = createSessionCoordinator(tenantCfg)
    const tabSuperAdmin = createSessionCoordinator(saCfg)

    const userA = { id: 1, companyId: 10, role: 'Admin' }
    const userB = { id: 2, companyId: 20, role: 'Admin' }
    const saUser = { id: 9, role: 'Super Admin' }

    const tokA = makeFakeJwt(600)
    const tokB = makeFakeJwt(600)
    const tokSa = makeFakeJwt(600)

    tabAuthedA.setScope(userA)
    tabAuthedA.setToken(tokA)
    tabAuthedA2.setScope(userA)
    tabAuthedA2.setToken(tokA)
    tabAuthedB.setScope(userB)
    tabAuthedB.setToken(tokB)
    tabSuperAdmin.setScope(saUser)
    tabSuperAdmin.setToken(tokSa)

    let expA = 0
    let expA2 = 0
    let expB = 0
    let expUnscoped = 0
    let expSa = 0

    tabAuthedA.onExpired(() => { expA += 1 })
    tabAuthedA2.onExpired(() => { expA2 += 1 })
    tabAuthedB.onExpired(() => { expB += 1 })
    tabUnscopedSibling.onExpired(() => { expUnscoped += 1 })
    tabSuperAdmin.onExpired(() => { expSa += 1 })

    // 1) Initial-restore failure (`scope === null`) notifies only other unscoped tabs, NEVER authenticated accounts!
    await assert.rejects(() =>
      tabNullInit.executeSingleFlightRefresh(async () => {
        const err = new Error('Missing initial refresh')
        err.response = { status: 401, data: { message: 'Missing' } }
        throw err
      })
    )
    assert.equal(expUnscoped, 1)
    assert.equal(expA, 0)
    assert.equal(expA2, 0)
    assert.equal(expB, 0)
    assert.equal(expSa, 0)
    assert.equal(tabAuthedA.getToken(), tokA)
    assert.equal(tabAuthedB.getToken(), tokB)
    assert.equal(tabSuperAdmin.getToken(), tokSa)

    // 2) Matching-scope SESSION_EXPIRED expires Tab A & Tab A2, leaving Account B and Super Admin untouched
    await assert.rejects(() =>
      tabAuthedA.executeSingleFlightRefresh(async () => {
        const err = new Error('Revoked A')
        err.response = { status: 401, data: { message: 'Revoked' } }
        throw err
      })
    )
    assert.equal(expA, 1)
    assert.equal(expA2, 1)
    assert.equal(tabAuthedA2.getToken(), null)
    assert.equal(expB, 0)
    assert.equal(tabAuthedB.getToken(), tokB)
    assert.equal(expSa, 0)
    assert.equal(tabSuperAdmin.getToken(), tokSa)
  } finally {
    globalThis.BroadcastChannel = originalBC
  }
})

test('10. M2: Wake handler skips duplicate zero-delay timer when token is expired, reschedules on success, and contexts match', async () => {
  ensureMockBrowserStorage()
  const { executeWakeSessionCheck, getProactiveRefreshDelayMs } = await import(
    '../src/utils/sessionRuntime.js'
  )

  const expiredToken = makeFakeJwt(-30)
  const healthyToken = makeFakeJwt(900)

  let refreshNowCalls = 0
  let scheduleNextCalls = 0
  const expiredResult = executeWakeSessionCheck({
    isOnline: true,
    hasActiveUser: true,
    getToken: () => expiredToken,
    refreshNow: () => { refreshNowCalls += 1 },
    scheduleNext: () => { scheduleNextCalls += 1 },
  })
  assert.equal(expiredResult, 'refreshing')
  assert.equal(refreshNowCalls, 1)
  assert.equal(scheduleNextCalls, 0)

  // Healthy token (>65s left) skips immediate network refresh & re-anchors timer without 0ms delay
  const healthyResult = executeWakeSessionCheck({
    isOnline: true,
    hasActiveUser: true,
    getToken: () => healthyToken,
    refreshNow: () => { refreshNowCalls += 1 },
    scheduleNext: () => { scheduleNextCalls += 1 },
  })
  assert.equal(healthyResult, 'rescheduled')
  assert.equal(refreshNowCalls, 1)
  assert.equal(scheduleNextCalls, 1)
  assert.ok(getProactiveRefreshDelayMs(healthyToken, 60) > 600_000)

  // Offline preserves session without refreshing or scheduling
  let offlineTriggered = 0
  const offlineResult = executeWakeSessionCheck({
    isOnline: false,
    hasActiveUser: true,
    getToken: () => expiredToken,
    onOffline: () => { offlineTriggered += 1 },
    refreshNow: () => { refreshNowCalls += 1 },
    scheduleNext: () => { scheduleNextCalls += 1 },
  })
  assert.equal(offlineResult, 'offline')
  assert.equal(offlineTriggered, 1)
  assert.equal(refreshNowCalls, 1)
  assert.equal(scheduleNextCalls, 1)

  const fs = await import('node:fs/promises')
  const [authCtxSrc, saCtxSrc] = await Promise.all([
    fs.readFile(new URL('../src/context/AuthContext.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/context/SuperAdminAuthContext.jsx', import.meta.url), 'utf8'),
  ])
  assert.match(authCtxSrc, /executeWakeSessionCheck/)
  assert.match(saCtxSrc, /executeWakeSessionCheck/)
})

test('11. M3: Wrong-password 401 on /settings/security/change-password skips refresh while expired access tokens still refresh', async () => {
  ensureMockBrowserStorage()
  const {
    default: api,
    setAccessToken,
    getAccessToken,
    markSessionHint,
    onSessionExpired,
  } = await import('../src/services/api.js')

  const validToken = makeFakeJwt(900)
  const freshToken = makeFakeJwt(900)
  setAccessToken(validToken)
  markSessionHint(true)

  let refreshCount = 0
  let expiredEvents = 0
  const unsub = onSessionExpired(() => { expiredEvents += 1 })

  // 1) Wrong current password on /settings/security/change-password returns 401 without calling /auth/refresh
  api.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    if (url.includes('/auth/refresh')) {
      refreshCount += 1
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { accessToken: freshToken, user: { id: 1, companyId: 10, role: 'Admin' } },
      }
    }
    if (url.includes('/settings/security/change-password')) {
      const err = new Error('Current password is incorrect.')
      err.config = config
      err.response = { status: 401, data: { message: 'Current password is incorrect.' } }
      throw err
    }
    return { status: 200, statusText: 'OK', headers: {}, config, data: { ok: true } }
  }

  await assert.rejects(
    () =>
      api.post('/settings/security/change-password', {
        currentPassword: 'Wrong@123',
        newPassword: 'NextStrong@456',
        confirmNewPassword: 'NextStrong@456',
      }),
    (err) =>
      err?.response?.status === 401 &&
      err?.response?.data?.message === 'Current password is incorrect.'
  )
  assert.equal(refreshCount, 0)
  assert.equal(expiredEvents, 0)
  assert.equal(getAccessToken(), validToken)

  // 2) Successful password change works cleanly
  api.defaults.adapter = async (config) => ({
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
    data: { message: 'Password updated successfully.' },
  })
  const okChange = await api.post('/settings/security/change-password', {
    currentPassword: 'Strong@123',
    newPassword: 'NextStrong@456',
    confirmNewPassword: 'NextStrong@456',
  })
  assert.equal(okChange.status, 200)

  // 3) Genuinely expired access token 401 on normal route still triggers automatic refresh & retry
  let customerAttempt = 0
  api.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    if (url.includes('/auth/refresh')) {
      refreshCount += 1
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { accessToken: freshToken, user: { id: 1, companyId: 10, role: 'Admin' } },
      }
    }
    customerAttempt += 1
    if (customerAttempt === 1) {
      const err = new Error('Token expired')
      err.config = config
      err.response = { status: 401, data: { message: 'Invalid or expired access token.' } }
      throw err
    }
    return { status: 200, statusText: 'OK', headers: {}, config, data: { items: [] } }
  }
  const custRes = await api.get('/customers')
  assert.equal(custRes.status, 200)
  assert.equal(refreshCount, 1)
  assert.equal(customerAttempt, 2)
  assert.equal(getAccessToken(), freshToken)
  unsub()
})

test('12. Login request applies bounded timeout, surfaces timeout error clearly, and wires dashboard chunk prefetch', async () => {
  ensureMockBrowserStorage()
  const fs = await import('node:fs/promises')
  const { classifyApiError } = await import('../src/utils/sessionRuntime.js')
  const { default: api, AUTH_LOGIN_TIMEOUT_MS } = await import('../src/services/api.js')
  const { SUPER_ADMIN_LOGIN_TIMEOUT_MS } = await import('../src/services/superAdminApi.js')
  const { login } = await import('../src/services/authService.js')

  assert.equal(typeof AUTH_LOGIN_TIMEOUT_MS, 'number')
  assert.ok(AUTH_LOGIN_TIMEOUT_MS >= 10000 && AUTH_LOGIN_TIMEOUT_MS <= 30000)
  assert.equal(typeof SUPER_ADMIN_LOGIN_TIMEOUT_MS, 'number')
  assert.ok(SUPER_ADMIN_LOGIN_TIMEOUT_MS >= 10000 && SUPER_ADMIN_LOGIN_TIMEOUT_MS <= 30000)

  assert.match(
    classifyApiError({ code: 'ECONNABORTED', message: 'timeout of 20000ms exceeded' }),
    /timed out/i
  )
  assert.match(
    classifyApiError({ message: 'timeout exceeded' }),
    /timed out/i
  )

  let capturedTimeout = null
  api.defaults.adapter = async (config) => {
    capturedTimeout = config.timeout
    return {
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: {
        accessToken: makeFakeJwt(900),
        user: { id: 1, companyId: 2, role: 'Admin', permissions: [] },
      },
    }
  }
  await login({ identifier: 'admin', password: 'Strong@123' })
  assert.equal(capturedTimeout, AUTH_LOGIN_TIMEOUT_MS)

  const loginPageSrc = await fs.readFile('src/pages/LoginPage.jsx', 'utf8')
  const saLoginPageSrc = await fs.readFile('src/pages/superAdmin/SuperAdminLoginPage.jsx', 'utf8')
  assert.ok(loginPageSrc.includes('prefetchRouteByPath'))
  assert.ok(saLoginPageSrc.includes('prefetchRouteByPath'))
  assert.ok(saLoginPageSrc.includes('/health'))
})
