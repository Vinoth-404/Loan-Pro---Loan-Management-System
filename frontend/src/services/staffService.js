import api from './api'

const ensurePasswordInFlight = new Map()

export async function listStaff(params = {}, signal) {
  const { data } = await api.get('/staff', { params, signal })
  return data
}

export async function getStaffDetails(id, signal) {
  const { data } = await api.get(`/staff/${id}`, { signal })
  return data
}

export async function createStaff(payload) {
  const { data } = await api.post('/staff', payload)
  return data
}

export async function updateStaff(id, payload) {
  const { data } = await api.put(`/staff/${id}`, payload)
  return data
}

export async function updateStaffStatus(id, status) {
  const { data } = await api.patch(`/staff/${id}/status`, { status })
  return data
}

export function ensureStaffTemporaryPassword(id) {
  const key = String(id)
  if (!ensurePasswordInFlight.has(key)) {
    const req = api
      .post(`/staff/${id}/temporary-password`)
      .then(({ data }) => data)
      .finally(() => {
        setTimeout(() => ensurePasswordInFlight.delete(key), 1500)
      })
    ensurePasswordInFlight.set(key, req)
  }
  return ensurePasswordInFlight.get(key)
}

export async function resetStaffTemporaryPassword(id) {
  const { data } = await api.post(`/staff/${id}/reset-password`)
  return data
}
