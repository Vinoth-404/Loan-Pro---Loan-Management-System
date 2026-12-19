import superAdminApi, {
  clearSuperAdminAccessToken,
  hasSuperAdminSessionHint,
  markSuperAdminSessionHint,
  performSuperAdminTokenRefresh,
  setSuperAdminAccessToken,
} from './superAdminApi'

export { hasSuperAdminSessionHint }

export async function loginSuperAdmin({
  username,
  password,
  rememberMe = false,
}) {
  const { data } = await superAdminApi.post('/super-admin/auth/login', {
    username,
    password,
    rememberMe,
  })
  setSuperAdminAccessToken(data.accessToken)
  markSuperAdminSessionHint(true)
  return data
}

export function refreshSuperAdminSession() {
  return performSuperAdminTokenRefresh()
}

export async function logoutSuperAdmin() {
  try {
    await superAdminApi.post('/super-admin/auth/logout')
  } finally {
    clearSuperAdminAccessToken()
    markSuperAdminSessionHint(false)
  }
}

export async function fetchSuperAdminDashboard(signal) {
  const { data } = await superAdminApi.get('/super-admin/dashboard', {
    signal,
  })
  return data
}

export async function listSuperAdminCompanies(params = {}, signal) {
  const { data } = await superAdminApi.get('/super-admin/companies', {
    params,
    signal,
  })
  return data
}

export async function fetchSuperAdminCompanyDetail(companyId, signal) {
  const { data } = await superAdminApi.get(
    `/super-admin/companies/${companyId}`,
    { signal }
  )
  return data
}

export async function updateSuperAdminCompany(companyId, payload) {
  const { data } = await superAdminApi.put(
    `/super-admin/companies/${companyId}`,
    payload
  )
  return data
}

export async function updateSuperAdminCompanyStatus(
  companyId,
  { status, reason }
) {
  const { data } = await superAdminApi.patch(
    `/super-admin/companies/${companyId}/status`,
    { status, reason }
  )
  return data
}

export async function archiveSuperAdminCompany(companyId, { reason } = {}) {
  const { data } = await superAdminApi.post(
    `/super-admin/companies/${companyId}/archive`,
    { reason }
  )
  return data
}

export async function restoreSuperAdminCompany(companyId) {
  const { data } = await superAdminApi.post(
    `/super-admin/companies/${companyId}/restore`
  )
  return data
}
