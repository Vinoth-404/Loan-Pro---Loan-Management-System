import axios from 'axios'

const SA_SESSION_HINT_KEY = 'lpm_sa_has_session'

let saAccessToken = null
let saRefreshPromise = null
const saSessionExpiredListeners = new Set()

export function markSuperAdminSessionHint(active) {
  try {
    if (active) {
      sessionStorage.setItem(SA_SESSION_HINT_KEY, '1')
    } else {
      sessionStorage.removeItem(SA_SESSION_HINT_KEY)
    }
  } catch {
    // Ignore storage access errors
  }
}

export function hasSuperAdminSessionHint() {
  try {
    return sessionStorage.getItem(SA_SESSION_HINT_KEY) === '1'
  } catch {
    return false
  }
}

export function getSuperAdminAccessToken() {
  return saAccessToken
}

export function setSuperAdminAccessToken(token) {
  saAccessToken = token || null
}

export function clearSuperAdminAccessToken() {
  saAccessToken = null
}

export function onSuperAdminSessionExpired(listener) {
  saSessionExpiredListeners.add(listener)
  return () => {
    saSessionExpiredListeners.delete(listener)
  }
}

function notifySuperAdminSessionExpired() {
  clearSuperAdminAccessToken()
  markSuperAdminSessionHint(false)
  for (const listener of saSessionExpiredListeners) {
    try {
      listener()
    } catch {
      // Ignore listener errors
    }
  }
}

export function extractSuperAdminApiError(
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

const superAdminApi = axios.create({
  baseURL: import.meta.env?.VITE_API_BASE_URL || 'http://localhost:5000/api',
  timeout: 10000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

export async function performSuperAdminTokenRefresh() {
  if (!saRefreshPromise) {
    saRefreshPromise = superAdminApi
      .post('/super-admin/auth/refresh')
      .then(({ data }) => {
        setSuperAdminAccessToken(data.accessToken)
        markSuperAdminSessionHint(true)
        return data
      })
      .catch((error) => {
        const status = error?.response?.status
        if (status === 401 || status === 403) {
          notifySuperAdminSessionExpired()
        } else {
          clearSuperAdminAccessToken()
        }
        throw error
      })
      .finally(() => {
        saRefreshPromise = null
      })
  }
  return saRefreshPromise
}

superAdminApi.interceptors.request.use((config) => {
  if (saAccessToken && !hasAuthHeader(config.headers)) {
    setAuthHeader(config.headers, saAccessToken)
  }
  return config
})

superAdminApi.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config
    const requestUrl = originalRequest?.url || ''

    const isAuthEndpoint =
      requestUrl.includes('/super-admin/auth/login') ||
      requestUrl.includes('/super-admin/auth/refresh') ||
      requestUrl.includes('/super-admin/auth/logout')

    const errorMsg = String(error.response?.data?.message || '').toLowerCase()
    const isPasswordVerificationFailure =
      requestUrl.includes('/super-admin/settings/password') &&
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
        const refreshed = await performSuperAdminTokenRefresh()
        setAuthHeader(originalRequest.headers, refreshed.accessToken)
        return superAdminApi(originalRequest)
      } catch (refreshError) {
        return Promise.reject(refreshError)
      }
    }

    return Promise.reject(error)
  }
)

export default superAdminApi
