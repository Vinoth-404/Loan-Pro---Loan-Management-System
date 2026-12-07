import api from './api'

export async function getMasterCategories(signal) {
  const { data } = await api.get('/master-data/categories', { signal })
  return data.categories
}

export async function listMasterRecords(category, params = {}, signal) {
  const { data } = await api.get(`/master-data/${category}`, {
    params,
    signal,
  })
  return data
}

export async function createMasterRecord(category, payload) {
  const { data } = await api.post(`/master-data/${category}`, payload)
  return data
}

export async function updateMasterRecord(category, id, payload) {
  const { data } = await api.put(`/master-data/${category}/${id}`, payload)
  return data
}

export async function toggleMasterRecordStatus(category, id, isActive) {
  const { data } = await api.patch(`/master-data/${category}/${id}/status`, {
    isActive,
  })
  return data
}

export async function getRolesOverview(signal) {
  const { data } = await api.get('/master-data/roles', { signal })
  return data
}

export async function getRolePermissions(roleName, signal) {
  const { data } = await api.get(
    `/master-data/roles/${encodeURIComponent(roleName)}/permissions`,
    { signal },
  )
  return data
}

export async function updateRolePermissions(roleName, grantedKeys) {
  const { data } = await api.put(
    `/master-data/roles/${encodeURIComponent(roleName)}/permissions`,
    { grantedKeys },
  )
  return data
}

export async function restoreDefaultRolePermissions(roleName) {
  const { data } = await api.post(
    `/master-data/roles/${encodeURIComponent(roleName)}/permissions/restore`,
  )
  return data
}

export async function createCustomRole(payload) {
  const { data } = await api.post('/master-data/roles', payload)
  return data
}

export async function updateCustomRole(roleName, payload) {
  const { data } = await api.put(
    `/master-data/roles/${encodeURIComponent(roleName)}`,
    payload,
  )
  return data
}

export async function updateCustomRoleStatus(roleName, isActive) {
  const { data } = await api.patch(
    `/master-data/roles/${encodeURIComponent(roleName)}/status`,
    { isActive },
  )
  return data
}

export async function deleteCustomRole(roleName) {
  const { data } = await api.delete(
    `/master-data/roles/${encodeURIComponent(roleName)}`,
  )
  return data
}
