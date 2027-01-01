import superAdminApi, {
  advanceSuperAdminSession,
  broadcastSuperAdminAuthEvent,
  clearSuperAdminAccessToken,
  hasSuperAdminSessionHint,
  markSuperAdminSessionHint,
  performSuperAdminTokenRefresh,
  setSuperAdminAccessToken,
  setSuperAdminSessionScope,
  SUPER_ADMIN_LOGIN_TIMEOUT_MS,
} from './superAdminApi.js'
import {
  buildCacheKey,
  buildPlatformScopeKey,
  cachedQuery,
  clearCacheNamespace,
  invalidateCachePrefixes,
  setCacheScope,
} from '../utils/queryCache.js'

export { hasSuperAdminSessionHint }

function invalidatePlatformAll() {
  invalidateCachePrefixes('platform', [
    'dashboard',
    'companies',
    'deletion-requests',
    'closure-requests',
    'settings',
  ])
}

export async function loginSuperAdmin({
  identifier,
  username,
  password,
  rememberMe = false,
}) {
  advanceSuperAdminSession({ abortPending: true })
  clearCacheNamespace('platform')
  markSuperAdminSessionHint(false)

  const { data } = await superAdminApi.post(
    '/super-admin/auth/login',
    {
      identifier: identifier ?? username,
      password,
      rememberMe,
    },
    { timeout: SUPER_ADMIN_LOGIN_TIMEOUT_MS },
  )
  setSuperAdminSessionScope(data.user)
  setSuperAdminAccessToken(data.accessToken)
  markSuperAdminSessionHint(true)
  setCacheScope('platform', buildPlatformScopeKey(data.user))
  broadcastSuperAdminAuthEvent('LOGIN', {
    userId: data.user?.id || null,
    role: 'Super Admin',
  })
  return data
}

export function refreshSuperAdminSession() {
  return performSuperAdminTokenRefresh()
}

export async function logoutSuperAdmin() {
  advanceSuperAdminSession({ abortPending: true })
  clearSuperAdminAccessToken()
  markSuperAdminSessionHint(false)
  clearCacheNamespace('platform')
  broadcastSuperAdminAuthEvent('LOGOUT')
  try {
    await superAdminApi.post('/super-admin/auth/logout')
  } catch {
    // Best-effort server cookie revocation; client session is already cleared
  }
}

export function fetchSuperAdminDashboard(signal, options = {}) {
  return cachedQuery({
    namespace: 'platform',
    key: 'dashboard',
    staleTimeMs: 15_000,
    forceRefresh: Boolean(options?.forceRefresh),
    signal,
    fetcher: async () => {
      const { data } = await superAdminApi.get('/super-admin/dashboard')
      return data
    },
  })
}

export function listSuperAdminCompanies(params = {}, signal) {
  return cachedQuery({
    namespace: 'platform',
    key: buildCacheKey('companies:list', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await superAdminApi.get('/super-admin/companies', {
        params,
      })
      return data
    },
  })
}

export function fetchSuperAdminCompanyDetail(companyId, signal) {
  return cachedQuery({
    namespace: 'platform',
    key: `companies:detail/${companyId}`,
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await superAdminApi.get(
        `/super-admin/companies/${companyId}`,
      )
      return data
    },
  })
}

export async function updateSuperAdminCompanyStatus(
  companyId,
  { status, reason }
) {
  const { data } = await superAdminApi.patch(
    `/super-admin/companies/${companyId}/status`,
    { status, reason }
  )
  invalidatePlatformAll()
  return data
}

export function fetchSuperAdminProfile(signal) {
  return cachedQuery({
    namespace: 'platform',
    key: 'settings:profile',
    staleTimeMs: 30_000,
    signal,
    fetcher: async () => {
      const { data } = await superAdminApi.get('/super-admin/settings/profile')
      return data
    },
  })
}

export async function updateSuperAdminProfile({
  fullName,
  username,
  mobileNumber,
  email,
}) {
  const { data } = await superAdminApi.put('/super-admin/settings/profile', {
    fullName,
    username,
    mobileNumber,
    email,
  })
  invalidatePlatformAll()
  return data
}

export async function changeSuperAdminPassword({
  currentPassword,
  newPassword,
  confirmNewPassword,
}) {
  const { data } = await superAdminApi.patch(
    '/super-admin/settings/password',
    {
      currentPassword,
      newPassword,
      confirmNewPassword,
    }
  )
  clearCacheNamespace('platform')
  clearSuperAdminAccessToken()
  markSuperAdminSessionHint(false)
  return data
}

export function listSuperAdminDeletionRequests(params = {}, signal) {
  return cachedQuery({
    namespace: 'platform',
    key: buildCacheKey('deletion-requests:list', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await superAdminApi.get('/super-admin/deletion-requests', {
        params,
      })
      return data
    },
  })
}

export function fetchSuperAdminDeletionRequestDetail(requestId, signal) {
  return cachedQuery({
    namespace: 'platform',
    key: `deletion-requests:detail/${requestId}`,
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await superAdminApi.get(
        `/super-admin/deletion-requests/${requestId}`,
      )
      return data
    },
  })
}

export async function approveSuperAdminDeletionRequest(
  requestId,
  { replacementAdminId, reviewReason } = {}
) {
  const { data } = await superAdminApi.post(
    `/super-admin/deletion-requests/${requestId}/approve`,
    {
      replacementAdminId: replacementAdminId || undefined,
      reviewReason: reviewReason || undefined,
    }
  )
  invalidatePlatformAll()
  return data
}

export async function rejectSuperAdminDeletionRequest(
  requestId,
  { reason } = {}
) {
  const { data } = await superAdminApi.post(
    `/super-admin/deletion-requests/${requestId}/reject`,
    { reason }
  )
  invalidatePlatformAll()
  return data
}

export async function fetchSuperAdminClosureRequests({
  status = 'Pending',
  search = '',
  page = 1,
  limit = 15,
  signal,
} = {}) {
  const key = buildCacheKey('closure-requests', {
    status,
    search,
    page,
    limit,
  })
  return cachedQuery({
    namespace: 'platform',
    key,
    ttlMs: 25_000,
    signal,
    fetcher: async (requestSignal) => {
      const { data } = await superAdminApi.get('/super-admin/closure-requests', {
        params: {
          status,
          search: search || undefined,
          page,
          limit,
        },
        signal: requestSignal,
      })
      return data
    },
  })
}

export async function fetchSuperAdminClosureRequestDetails(requestId, signal) {
  const key = buildCacheKey('closure-requests', { detail: requestId })
  return cachedQuery({
    namespace: 'platform',
    key,
    ttlMs: 20_000,
    signal,
    fetcher: async (requestSignal) => {
      const { data } = await superAdminApi.get(
        `/super-admin/closure-requests/${requestId}`,
        { signal: requestSignal }
      )
      return data
    },
  })
}

export async function approveSuperAdminClosureRequest(
  requestId,
  { approvalNote, confirmAcknowledged } = {}
) {
  const { data } = await superAdminApi.post(
    `/super-admin/closure-requests/${requestId}/approve`,
    {
      approvalNote,
      confirmAcknowledged: Boolean(confirmAcknowledged),
    }
  )
  invalidatePlatformAll()
  return data
}

export async function rejectSuperAdminClosureRequest(
  requestId,
  { rejectionReason } = {}
) {
  const { data } = await superAdminApi.post(
    `/super-admin/closure-requests/${requestId}/reject`,
    { rejectionReason }
  )
  invalidatePlatformAll()
  return data
}

export async function fetchSuperAdminRetentionPolicy(signal) {
  const key = buildCacheKey('settings', { kind: 'retention-policy' })
  return cachedQuery({
    namespace: 'platform',
    key,
    ttlMs: 25_000,
    signal,
    fetcher: async (requestSignal) => {
      const { data } = await superAdminApi.get(
        '/super-admin/settings/retention-policy',
        { signal: requestSignal }
      )
      return data
    },
  })
}

export async function updateSuperAdminRetentionPolicy({ retentionDays }) {
  const { data } = await superAdminApi.put(
    '/super-admin/settings/retention-policy',
    { retentionDays }
  )
  invalidatePlatformAll()
  return data
}

export async function fetchSuperAdminDeletionEligibility(companyId, signal) {
  const { data } = await superAdminApi.get(
    `/super-admin/companies/${companyId}/deletion-eligibility`,
    { signal }
  )
  return data
}

export async function updateSuperAdminCompanyLegalHold(
  companyId,
  { legalHold, reason } = {}
) {
  const { data } = await superAdminApi.patch(
    `/super-admin/companies/${companyId}/legal-hold`,
    {
      legalHold: Boolean(legalHold),
      reason: reason || '',
    }
  )
  invalidatePlatformAll()
  return data
}

export async function exportSuperAdminCompanyData(companyId) {
  const response = await superAdminApi.get(
    `/super-admin/companies/${companyId}/export`,
    { responseType: 'blob' }
  )
  const disposition = response.headers?.['content-disposition'] || ''
  const match = /filename="?([^"]+)"?/i.exec(disposition)
  const fileName = match ? match[1] : `loan-pro-company-${companyId}-export.json`
  const checksum = response.headers?.['x-export-checksum'] || null

  const blob =
    response.data instanceof Blob
      ? response.data
      : new Blob([JSON.stringify(response.data)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
  invalidatePlatformAll()
  return { fileName, checksum }
}

export async function permanentlyDeleteSuperAdminCompany(
  companyId,
  { confirmedCompanyName, password, finalConfirm } = {}
) {
  const { data } = await superAdminApi.post(
    `/super-admin/companies/${companyId}/permanent-delete`,
    {
      confirmedCompanyName,
      password,
      finalConfirm: Boolean(finalConfirm),
    }
  )
  invalidatePlatformAll()
  return data
}
