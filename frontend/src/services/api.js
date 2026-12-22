import axios from 'axios'

const SESSION_HINT_KEY = 'lpm_has_session'

let accessToken = null
let refreshPromise = null
const sessionExpiredListeners = new Set()

export function markSessionHint(active) {
  try {
    if (active) {
      sessionStorage.setItem(SESSION_HINT_KEY, '1')
    } else {
      sessionStorage.removeItem(SESSION_HINT_KEY)
    }
  } catch {
    // Ignore storage access errors
  }
}

export function hasSessionHint() {
  try {
    return sessionStorage.getItem(SESSION_HINT_KEY) === '1'
  } catch {
    return false
  }
}

export function getAccessToken() {
  return accessToken
}

export function setAccessToken(token) {
  accessToken = token || null
}

export function clearAccessToken() {
  accessToken = null
}

export function onSessionExpired(listener) {
  sessionExpiredListeners.add(listener)
  return () => {
    sessionExpiredListeners.delete(listener)
  }
}

function notifySessionExpired() {
  clearAccessToken()
  markSessionHint(false)
  for (const listener of sessionExpiredListeners) {
    try {
      listener()
    } catch {
      // Ignore listener errors
    }
  }
}

export function extractApiError(
  error,
  fallbackMessage = 'Something went wrong. Please try again.'
) {
  if (error?.response?.data?.message) {
    return error.response.data.message
  }
  if (error?.code === 'ERR_NETWORK') {
    return 'Unable to reach the server. Please check if the backend is running.'
  }
  return fallbackMessage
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

const api = axios.create({
  baseURL: import.meta.env?.VITE_API_BASE_URL || 'http://localhost:5000/api',
  timeout: 10000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

/**
 * Single-flight refresh lock shared across AuthContext session restoration
 * and automatic 401 retry interceptors to prevent refresh-token rotation races.
 */
export async function performTokenRefresh() {
  if (!refreshPromise) {
    refreshPromise = api
      .post('/auth/refresh')
      .then(({ data }) => {
        setAccessToken(data.accessToken)
        markSessionHint(true)
        return data
      })
      .catch((error) => {
        const status = error?.response?.status
        if (status === 401 || status === 403) {
          notifySessionExpired()
        } else {
          clearAccessToken()
        }
        throw error
      })
      .finally(() => {
        refreshPromise = null
      })
  }
  return refreshPromise
}

api.interceptors.request.use((config) => {
  if (accessToken && !hasAuthHeader(config.headers)) {
    setAuthHeader(config.headers, accessToken)
  }
  return config
})

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config
    const requestUrl = originalRequest?.url || ''

    const isAuthEndpoint =
      requestUrl.includes('/auth/login') ||
      requestUrl.includes('/auth/refresh') ||
      requestUrl.includes('/auth/logout')

    const errorMsg = String(error.response?.data?.message || '').toLowerCase()
    const isPasswordVerificationFailure =
      requestUrl.includes('/account-deletion-requests') &&
      !errorMsg.includes('token')

    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isAuthEndpoint &&
      !isPasswordVerificationFailure
    ) {
      originalRequest._retry = true
      try {
        const refreshed = await performTokenRefresh()
        setAuthHeader(originalRequest.headers, refreshed.accessToken)
        return api(originalRequest)
      } catch (refreshError) {
        return Promise.reject(refreshError)
      }
    }

    return Promise.reject(error)
  }
)

export default api
