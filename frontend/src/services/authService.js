import api, {
  advanceTenantSession,
  AUTH_LOGIN_TIMEOUT_MS,
  broadcastTenantAuthEvent,
  clearAccessToken,
  hasSessionHint,
  markSessionHint,
  performTokenRefresh,
  setAccessToken,
  setTenantSessionScope,
} from './api.js'
import { buildTenantScopeKey, clearCacheNamespace, setCacheScope } from '../utils/queryCache.js'

export { hasSessionHint }

export async function login({ identifier, password, rememberMe = false }) {
  // End any prior session's pending requests and cached data before authenticating new user
  advanceTenantSession({ abortPending: true })
  clearCacheNamespace('tenant')
  markSessionHint(false)

  const { data } = await api.post(
    '/auth/login',
    {
      identifier,
      password,
      rememberMe,
    },
    { timeout: AUTH_LOGIN_TIMEOUT_MS },
  )
  setTenantSessionScope(data.user)
  setAccessToken(data.accessToken)
  markSessionHint(true)
  setCacheScope('tenant', buildTenantScopeKey(data.user))
  broadcastTenantAuthEvent('LOGIN', {
    userId: data.user?.id || null,
    companyId: data.user?.companyId || null,
    role: data.user?.role || null,
  })
  return data
}

export async function registerCompanyAccount(payload) {
  const { data } = await api.post('/auth/register', payload)
  return data
}

export const registerCustomerAccount = registerCompanyAccount

export function refreshSession() {
  return performTokenRefresh()
}

export async function fetchCurrentUser(signal) {
  const { data } = await api.get('/auth/me', { signal })
  return data.user
}

export async function changePassword({
  currentPassword,
  newPassword,
  confirmNewPassword,
}) {
  const { data } = await api.post('/auth/change-password', {
    currentPassword,
    newPassword,
    confirmNewPassword,
  })
  if (data?.accessToken) {
    if (data?.user) {
      setTenantSessionScope(data.user)
    }
    setAccessToken(data.accessToken)
    markSessionHint(true)
  }
  return data
}

export async function logout() {
  advanceTenantSession({ abortPending: true })
  clearAccessToken()
  markSessionHint(false)
  clearCacheNamespace('tenant')
  broadcastTenantAuthEvent('LOGOUT')
  try {
    await api.post('/auth/logout')
  } catch {
    // Best-effort server cookie revocation; client session is already cleared
  }
}
