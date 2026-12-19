import api from './api'

export async function listCustomers(params = {}, signal) {
  const { data } = await api.get('/customers', { params, signal })
  return data
}

export async function getCustomerProfile(customerId, signal) {
  const { data } = await api.get(`/customers/${customerId}`, { signal })
  return data
}

export async function getOwnCustomerProfile(signal) {
  const { data } = await api.get('/customers/me', { signal })
  return data
}

export async function createCustomer(payload) {
  const { data } = await api.post('/customers', payload)
  return data
}

export async function updateCustomer(customerId, payload) {
  const { data } = await api.put(`/customers/${customerId}`, payload)
  return data
}

export async function updateCustomerStatus(customerId, isActive) {
  const { data } = await api.patch(`/customers/${customerId}/status`, {
    isActive,
  })
  return data
}

export async function uploadKycDocument(customerId, payload) {
  const { data } = await api.post(`/customers/${customerId}/kyc`, payload)
  return data
}

export async function replaceKycDocument(customerId, docId, payload) {
  const { data } = await api.put(`/customers/${customerId}/kyc/${docId}`, payload)
  return data
}

export async function submitKycForVerification(customerId) {
  const { data } = await api.post(`/customers/${customerId}/kyc/submit`)
  return data
}

export async function fetchKycDocumentBlob(
  customerId,
  docId,
  side = 'front',
) {
  const response = await api.get(`/customers/${customerId}/kyc/${docId}/file`, {
    params: { side },
    responseType: 'blob',
  })
  return response.data
}

export async function verifyKycDocument(customerId, docId) {
  const { data } = await api.patch(
    `/customers/${customerId}/kyc/${docId}/verify`,
  )
  return data
}

export async function rejectKycDocument(customerId, docId, rejectionReason) {
  const { data } = await api.patch(
    `/customers/${customerId}/kyc/${docId}/reject`,
    { rejectionReason },
  )
  return data
}

export async function assignCollector(customerId, payload) {
  const { data } = await api.put(`/customers/${customerId}/collector`, payload)
  return data
}

export async function submitAadhaarKyc(customerId, payload) {
  const { data } = await api.post(`/customers/${customerId}/aadhaar-kyc`, payload, {
    timeout: 60000,
  })
  return data
}

export async function fetchAadhaarKycFileBlob(
  customerId,
  verificationId,
  kind = 'aadhaar',
) {
  const response = await api.get(
    `/customers/${customerId}/aadhaar-kyc/${verificationId}/file`,
    {
      params: { kind },
      responseType: 'blob',
    },
  )
  return response.data
}

export async function reviewAadhaarKyc(customerId, verificationId, payload) {
  const { data } = await api.patch(
    `/customers/${customerId}/aadhaar-kyc/${verificationId}/review`,
    payload,
  )
  return data
}

export async function purgeAadhaarKycDocuments(customerId, verificationId) {
  const { data } = await api.delete(
    `/customers/${customerId}/aadhaar-kyc/${verificationId}/documents`,
  )
  return data
}

export async function getCustomerLoginCredentials(customerId, signal) {
  const { data } = await api.get(`/customers/${customerId}/login-credentials`, {
    signal,
  })
  return data
}

export async function generateCustomerLoginCredentials(customerId) {
  const { data } = await api.post(`/customers/${customerId}/login-credentials`)
  return data
}

export async function resetCustomerPassword(customerId) {
  const { data } = await api.post(`/customers/${customerId}/reset-password`)
  return data
}
