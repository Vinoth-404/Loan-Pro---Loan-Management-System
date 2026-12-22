import api from './api'
import {
  cachedQuery,
  clearCacheNamespace,
  invalidateCachePrefixes,
} from '../utils/queryCache'

export function getRuntimePreferences(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'settings:preferences',
    staleTimeMs: 45_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/settings/preferences')
      return data
    },
  })
}

export function getAdminSettings(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'settings:admin',
    staleTimeMs: 30_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/settings')
      return data
    },
  })
}

export async function updateCompanyProfile(payload) {
  const { data } = await api.put('/settings/company', payload)
  invalidateCachePrefixes('tenant', ['settings', 'dashboard', 'reports'])
  return data
}

export async function updateBusinessSettings(payload) {
  const { data } = await api.put('/settings/business', payload)
  invalidateCachePrefixes('tenant', ['settings', 'loans', 'reports'])
  return data
}

export async function changeOwnPassword(payload) {
  const { data } = await api.post('/settings/security/change-password', payload)
  invalidateCachePrefixes('tenant', ['settings'])
  return data
}

export async function downloadDatabaseBackup() {
  const response = await api.get('/settings/backup', {
    responseType: 'blob',
    timeout: 60000,
  })
  const disposition = response.headers['content-disposition'] || ''
  const match = disposition.match(/filename="?([^"]+)"?/i)
  return {
    blob: response.data,
    filename: match?.[1] || 'loan-pro-backup.json',
  }
}

export async function restoreDatabaseBackup(payload) {
  const { data } = await api.post('/settings/backup/restore', payload, {
    timeout: 60000,
  })
  clearCacheNamespace('tenant')
  return data
}
