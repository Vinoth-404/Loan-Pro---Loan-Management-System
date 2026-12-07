import api from './api'

export async function getAdminDashboardOverview(signal) {
  const { data } = await api.get('/dashboard/overview', { signal })
  return data
}
