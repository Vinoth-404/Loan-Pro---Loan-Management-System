import api from './api'
import {
  buildCacheKey,
  cachedQuery,
  invalidateCachePrefixes,
} from '../utils/queryCache'

const ensurePasswordInFlight = new Map()

function invalidateStaffRelated() {
  invalidateCachePrefixes('tenant', [
    'staff',
    'dashboard',
    'customers',
    'loans',
    'collections',
    'reports',
  ])
}

export function listStaff(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('staff:list', params),
    staleTimeMs: 20_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/staff', { params })
      return data
    },
  })
}

export function getStaffDetails(id, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: `staff:detail/${id}`,
    staleTimeMs: 20_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get(`/staff/${id}`)
      return data
    },
  })
}

export async function createStaff(payload) {
  const { data } = await api.post('/staff', payload)
  invalidateStaffRelated()
  return data
}

export async function updateStaff(id, payload) {
  const { data } = await api.put(`/staff/${id}`, payload)
  invalidateStaffRelated()
  return data
}

export async function updateStaffStatus(id, status) {
  const { data } = await api.patch(`/staff/${id}/status`, { status })
  invalidateStaffRelated()
  return data
}

export function ensureStaffTemporaryPassword(id) {
  const key = String(id)
  if (!ensurePasswordInFlight.has(key)) {
    const req = api
      .post(`/staff/${id}/temporary-password`)
      .then(({ data }) => {
        invalidateStaffRelated()
        return data
      })
      .finally(() => {
        setTimeout(() => ensurePasswordInFlight.delete(key), 1500)
      })
    ensurePasswordInFlight.set(key, req)
  }
  return ensurePasswordInFlight.get(key)
}

export async function resetStaffTemporaryPassword(id) {
  const { data } = await api.post(`/staff/${id}/reset-password`)
  invalidateStaffRelated()
  return data
}
