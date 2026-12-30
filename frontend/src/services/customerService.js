import api from './api'
import {
  buildCacheKey,
  cachedQuery,
  invalidateCachePrefixes,
} from '../utils/queryCache'

function invalidateCustomerRelated() {
  invalidateCachePrefixes('tenant', [
    'customers',
    'dashboard',
    'loans',
    'collections',
    'reports',
  ])
}

export function listCustomers(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('customers:list', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/customers', { params })
      return data
    },
  })
}

export function getCustomerProfile(customerId, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: `customers:detail/${customerId}`,
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get(`/customers/${customerId}`)
      return data
    },
  })
}

export function getOwnCustomerProfile(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'customers:me',
    staleTimeMs: 20_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/customers/me')
      return data
    },
  })
}

export async function updateOwnCustomerProfile(payload) {
  const { data } = await api.put('/customers/me', payload)
  invalidateCustomerRelated()
  return data
}

export async function createCustomer(payload) {
  const { data } = await api.post('/customers', payload)
  invalidateCustomerRelated()
  return data
}

export async function updateCustomer(customerId, payload) {
  const { data } = await api.put(`/customers/${customerId}`, payload)
  invalidateCustomerRelated()
  return data
}

export async function updateCustomerStatus(customerId, isActive) {
  const { data } = await api.patch(`/customers/${customerId}/status`, {
    isActive,
  })
  invalidateCustomerRelated()
  return data
}

export async function uploadKycDocument(customerId, payload) {
  const { data } = await api.post(`/customers/${customerId}/kyc`, payload)
  invalidateCustomerRelated()
  return data
}

export async function replaceKycDocument(customerId, docId, payload) {
  const { data } = await api.put(`/customers/${customerId}/kyc/${docId}`, payload)
  invalidateCustomerRelated()
  return data
}

export async function submitKycForVerification(customerId) {
  const { data } = await api.post(`/customers/${customerId}/kyc/submit`)
  invalidateCustomerRelated()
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
  invalidateCustomerRelated()
  return data
}

export async function rejectKycDocument(customerId, docId, rejectionReason) {
  const { data } = await api.patch(
    `/customers/${customerId}/kyc/${docId}/reject`,
    { rejectionReason },
  )
  invalidateCustomerRelated()
  return data
}

export async function assignCollector(customerId, payload) {
  const { data } = await api.put(`/customers/${customerId}/collector`, payload)
  invalidateCustomerRelated()
  return data
}

export async function submitAadhaarKyc(customerId, payload) {
  const { data } = await api.post(`/customers/${customerId}/aadhaar-kyc`, payload, {
    timeout: 60000,
  })
  invalidateCustomerRelated()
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
  invalidateCustomerRelated()
  return data
}

export async function purgeAadhaarKycDocuments(customerId, verificationId) {
  const { data } = await api.delete(
    `/customers/${customerId}/aadhaar-kyc/${verificationId}/documents`,
  )
  invalidateCustomerRelated()
  return data
}

export function getCustomerLoginCredentials(customerId, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: `customers:credentials/${customerId}`,
    staleTimeMs: 10_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get(`/customers/${customerId}/login-credentials`)
      return data
    },
  })
}

export async function generateCustomerLoginCredentials(customerId) {
  const { data } = await api.post(`/customers/${customerId}/login-credentials`)
  invalidateCustomerRelated()
  return data
}

export async function resetCustomerPassword(customerId) {
  const { data } = await api.post(`/customers/${customerId}/reset-password`)
  invalidateCustomerRelated()
  return data
}
