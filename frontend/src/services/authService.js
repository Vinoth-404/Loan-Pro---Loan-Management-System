import api, {
  clearAccessToken,
  hasSessionHint,
  markSessionHint,
  performTokenRefresh,
  setAccessToken,
} from './api'

export { hasSessionHint }

export async function login({ identifier, password, rememberMe = false }) {
  const { data } = await api.post('/auth/login', {
    identifier,
    password,
    rememberMe,
  })
  setAccessToken(data.accessToken)
  markSessionHint(true)
  return data
}

export async function fetchRegistrationConfig(signal) {
  const { data } = await api.get('/auth/register-config', { signal })
  return data
}

export async function registerCustomerAccount(payload) {
  const { data } = await api.post('/auth/register', payload)
  return data
}

export function refreshSession() {
  return performTokenRefresh()
}

export async function fetchCurrentUser(signal) {
  const { data } = await api.get('/auth/me', { signal })
  return data.user
}

export async function logout() {
  try {
    await api.post('/auth/logout')
  } finally {
    clearAccessToken()
    markSessionHint(false)
  }
}
