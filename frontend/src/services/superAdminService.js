import superAdminApi, {
  clearSuperAdminAccessToken,
  hasSuperAdminSessionHint,
  markSuperAdminSessionHint,
  performSuperAdminTokenRefresh,
  setSuperAdminAccessToken,
} from './superAdminApi'

export { hasSuperAdminSessionHint }

export async function loginSuperAdmin({
  identifier,
  username,
  password,
  rememberMe = false,
}) {
  const { data } = await superAdminApi.post('/super-admin/auth/login', {
    identifier: identifier ?? username,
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

export async function fetchSuperAdminProfile(signal) {
  const { data } = await superAdminApi.get('/super-admin/settings/profile', {
    signal,
  })
  return data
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
  clearSuperAdminAccessToken()
  markSuperAdminSessionHint(false)
  return data
}

export async function listSuperAdminDeletionRequests(params = {}, signal) {
  const { data } = await superAdminApi.get('/super-admin/deletion-requests', {
    params,
    signal,
  })
  return data
}

export async function fetchSuperAdminDeletionRequestDetail(requestId, signal) {
  const { data } = await superAdminApi.get(
    `/super-admin/deletion-requests/${requestId}`,
    { signal }
  )
  return data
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
  return data
}
