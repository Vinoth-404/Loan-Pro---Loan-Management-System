import api from './api'
import {
  buildCacheKey,
  cachedQuery,
  invalidateCachePrefixes,
} from '../utils/queryCache'

function invalidateMasterDataRelated() {
  invalidateCachePrefixes('tenant', [
    'master-data',
    'loans',
    'customers',
    'collections',
    'accounts',
    'staff',
    'reports',
  ])
}

export function getMasterCategories(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'master-data:categories',
    staleTimeMs: 30_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/master-data/categories')
      return data.categories
    },
  })
}

export function listMasterRecords(category, params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey(`master-data:${category}`, params),
    staleTimeMs: 25_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get(`/master-data/${category}`, { params })
      return data
    },
  })
}

export async function createMasterRecord(category, payload) {
  const { data } = await api.post(`/master-data/${category}`, payload)
  invalidateMasterDataRelated()
  return data
}

export async function updateMasterRecord(category, id, payload) {
  const { data } = await api.put(`/master-data/${category}/${id}`, payload)
  invalidateMasterDataRelated()
  return data
}

export async function toggleMasterRecordStatus(category, id, isActive) {
  const { data } = await api.patch(`/master-data/${category}/${id}/status`, {
    isActive,
  })
  invalidateMasterDataRelated()
  return data
}

export function getRolesOverview(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'master-data:roles',
    staleTimeMs: 25_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/master-data/roles')
      return data
    },
  })
}

export function getRolePermissions(roleName, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: `master-data:roles/${encodeURIComponent(roleName)}/permissions`,
    staleTimeMs: 25_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get(
        `/master-data/roles/${encodeURIComponent(roleName)}/permissions`,
      )
      return data
    },
  })
}

export async function updateRolePermissions(roleName, grantedKeys) {
  const { data } = await api.put(
    `/master-data/roles/${encodeURIComponent(roleName)}/permissions`,
    { grantedKeys },
  )
  invalidateMasterDataRelated()
  return data
}

export async function restoreDefaultRolePermissions(roleName) {
  const { data } = await api.post(
    `/master-data/roles/${encodeURIComponent(roleName)}/permissions/restore`,
  )
  invalidateMasterDataRelated()
  return data
}

export async function createCustomRole(payload) {
  const { data } = await api.post('/master-data/roles', payload)
  invalidateMasterDataRelated()
  return data
}

export async function updateCustomRole(roleName, payload) {
  const { data } = await api.put(
    `/master-data/roles/${encodeURIComponent(roleName)}`,
    payload,
  )
  invalidateMasterDataRelated()
  return data
}

export async function updateCustomRoleStatus(roleName, isActive) {
  const { data } = await api.patch(
    `/master-data/roles/${encodeURIComponent(roleName)}/status`,
    { isActive },
  )
  invalidateMasterDataRelated()
  return data
}

export async function deleteCustomRole(roleName) {
  const { data } = await api.delete(
    `/master-data/roles/${encodeURIComponent(roleName)}`,
  )
  invalidateMasterDataRelated()
  return data
}
