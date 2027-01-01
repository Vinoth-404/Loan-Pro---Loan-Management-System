import axios from 'axios'
import {
  classifyApiError,
  combineAbortSignals,
  createSessionCoordinator,
  createStaleSessionError,
  isJwtExpiringSoon,
  isStaleSessionError,
} from '../utils/sessionRuntime.js'

const coordinator = createSessionCoordinator({
  hintKey: 'lpm_has_session',
  syncStorageKey: 'lpm_has_session_sync',
  broadcastChannelName: 'lpm_tenant_auth_channel',
  eventStorageKey: 'lpm_tenant_auth_event',
  lockName: 'lpm_tenant_refresh_lock',
  resolveScope: (u) =>
    u ? `tenant:${u.companyId || 0}:${u.id}:${u.role || ''}` : null,
})

export function markSessionHint(active) {
  coordinator.markHint(active)
}

export function hasSessionHint() {
  return coordinator.hasHint()
}

export function getAccessToken() {
  return coordinator.getToken()
}

export function setAccessToken(token) {
  coordinator.setToken(token)
}

export function clearAccessToken() {
  coordinator.clearToken()
}

export function getTenantSessionEpoch() {
  return coordinator.getEpoch()
}

export function advanceTenantSession(options) {
  coordinator.clearToken()
  return coordinator.advanceSession(options)
}

export function onSessionExpired(listener) {
  return coordinator.onExpired(listener)
}

export function onTenantTokenUpdated(listener) {
  return coordinator.onTokenUpdated(listener)
}

export function setTenantSessionScope(user) {
  coordinator.setScope(user)
}

export function subscribeTenantAuthEvents(listener) {
  return coordinator.subscribeCrossTabEvents(listener)
}

export function broadcastTenantAuthEvent(type, payload) {
  coordinator.broadcastEvent(type, payload)
}

export function extractApiError(
  error,
  fallbackMessage = 'Something went wrong. Please try again.'
) {
  return classifyApiError(error, fallbackMessage)
}

function setAuthHeader(headers, token) {
  if (!headers) return
  if (typeof headers.set === 'function') {
    headers.set('Authorization', `Bearer ${token}`)
  } else {
    headers.Authorization = `Bearer ${token}`
  }
}

function hasAuthHeader(headers) {
  if (!headers) return false
  if (typeof headers.has === 'function') {
    return headers.has('Authorization')
  }
  return Boolean(headers.Authorization || headers.authorization)
}

function extractBearerToken(headers) {
  if (!headers) return ''
  const raw =
    typeof headers.get === 'function'
      ? headers.get('Authorization')
      : headers.Authorization || headers.authorization || ''
  const str = String(raw || '')
  return str.startsWith('Bearer ') ? str.slice(7).trim() : ''
}

function isAuthLifecycleUrl(url = '') {
  return (
    url.includes('/auth/login') ||
    url.includes('/auth/refresh') ||
    url.includes('/auth/logout') ||
    url.includes('/auth/register')
  )
}

export const DEFAULT_API_TIMEOUT_MS = 15000
export const AUTH_LOGIN_TIMEOUT_MS = 20000

const api = axios.create({
  baseURL: import.meta.env?.VITE_API_BASE_URL || 'http://localhost:5000/api',
  timeout: DEFAULT_API_TIMEOUT_MS,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

export async function performTokenRefresh(options = {}) {
  return coordinator.executeSingleFlightRefresh(async () => {
    const { data } = await api.post('/auth/refresh')
    return data
  }, options)
}

export async function ensureFreshAccessToken({ force = false } = {}) {
  const token = coordinator.getToken()
  if (force || !token || isJwtExpiringSoon(token, 65)) {
    const online = typeof navigator === 'undefined' || navigator.onLine !== false
    return performTokenRefresh({
      bypassCooldown: online,
      forceRefresh: Boolean(force),
    })
  }
  return { accessToken: token }
}

api.interceptors.request.use(async (config) => {
  const requestUrl = config?.url || ''
  if (config._sessionEpoch === undefined) {
    config._sessionEpoch = coordinator.getEpoch()
  }

  const isAuthEndpoint = isAuthLifecycleUrl(requestUrl)

  if (!isAuthEndpoint) {
    if (config._sessionEpoch !== coordinator.getEpoch()) {
      throw createStaleSessionError()
    }

    const currentToken = coordinator.getToken()
    if (
      currentToken &&
      !hasAuthHeader(config.headers) &&
      isJwtExpiringSoon(currentToken, 45) &&
      !config._retry
    ) {
      const alreadyExpired = isJwtExpiringSoon(currentToken, 0)
      const online = typeof navigator === 'undefined' || navigator.onLine !== false
      try {
        const refreshed = await performTokenRefresh({
          bypassCooldown: alreadyExpired && online,
        })
        if (config._sessionEpoch !== coordinator.getEpoch()) {
          throw createStaleSessionError()
        }
        if (refreshed?.accessToken) {
          setAuthHeader(config.headers, refreshed.accessToken)
        }
      } catch (err) {
        if (
          isStaleSessionError(err) ||
          err?.response?.status === 401 ||
          err?.response?.status === 403 ||
          alreadyExpired
        ) {
          throw err
        }
        // If current token has remaining validity before expiry, allow request cleanly
      }
    }

    config.signal = combineAbortSignals(config.signal, coordinator.getAbortSignal())
  }

  const latestToken = coordinator.getToken()
  if (latestToken && !hasAuthHeader(config.headers) && !isAuthEndpoint) {
    setAuthHeader(config.headers, latestToken)
  }
  return config
})

api.interceptors.response.use(
  (response) => {
    const reqEpoch = response?.config?._sessionEpoch
    const requestUrl = response?.config?.url || ''
    if (
      reqEpoch !== undefined &&
      !isAuthLifecycleUrl(requestUrl) &&
      reqEpoch !== coordinator.getEpoch()
    ) {
      return Promise.reject(createStaleSessionError())
    }
    return response
  },
  async (error) => {
    const originalRequest = error?.config
    const requestUrl = originalRequest?.url || ''
    const isAuthEndpoint = isAuthLifecycleUrl(requestUrl)

    if (
      originalRequest?._sessionEpoch !== undefined &&
      !isAuthEndpoint &&
      originalRequest._sessionEpoch !== coordinator.getEpoch()
    ) {
      return Promise.reject(createStaleSessionError())
    }

    const errorMsg = String(error?.response?.data?.message || '').toLowerCase()
    const isPasswordVerificationFailure =
      (requestUrl.includes('/account-deletion-requests') ||
        requestUrl.includes('/auth/change-password') ||
        requestUrl.includes('/settings/security/change-password') ||
        requestUrl.includes('/company-closure')) &&
      !errorMsg.includes('token')

    if (
      error?.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isAuthEndpoint &&
      !isPasswordVerificationFailure
    ) {
      originalRequest._retry = true
      try {
        const sentToken = extractBearerToken(originalRequest.headers)
        const currentToken = coordinator.getToken()
        let nextToken = null
        if (
          currentToken &&
          sentToken &&
          currentToken !== sentToken &&
          !isJwtExpiringSoon(currentToken, 15)
        ) {
          nextToken = currentToken
        } else {
          const online =
            typeof navigator === 'undefined' || navigator.onLine !== false
          const refreshed = await performTokenRefresh({ bypassCooldown: online })
          nextToken = refreshed?.accessToken || coordinator.getToken()
        }
        if (originalRequest._sessionEpoch !== coordinator.getEpoch()) {
          return Promise.reject(createStaleSessionError())
        }
        if (nextToken) {
          setAuthHeader(originalRequest.headers, nextToken)
        }
        return api(originalRequest)
      } catch (refreshError) {
        return Promise.reject(refreshError)
      }
    }

    return Promise.reject(error)
  }
)

export default api
