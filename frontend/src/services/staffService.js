import api from './api'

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

export async function generateStaffPassword() {
  const { data } = await api.post('/staff/generate-password')
  return data
}

export async function resetStaffCredentials(id, mode = 'reset') {
  const { data } = await api.post(`/staff/${id}/credentials/reset`, { mode })
  return data
}
