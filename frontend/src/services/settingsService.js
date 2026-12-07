import api from './api'

export async function getRuntimePreferences(signal) {
  const { data } = await api.get('/settings/preferences', { signal })
  return data
}

export async function getAdminSettings(signal) {
  const { data } = await api.get('/settings', { signal })
  return data
}

export async function updateCompanyProfile(payload) {
  const { data } = await api.put('/settings/company', payload)
  return data
}

export async function updateBusinessSettings(payload) {
  const { data } = await api.put('/settings/business', payload)
  return data
}

export async function changeOwnPassword(payload) {
  const { data } = await api.post('/settings/security/change-password', payload)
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
  return data
}
