import api from './api'
import { cachedQuery } from '../utils/queryCache'

export function getAdminDashboardOverview(signal, options = {}) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'dashboard:overview',
    staleTimeMs: 15_000,
    forceRefresh: Boolean(options?.forceRefresh),
    signal,
    fetcher: async () => {
      const { data } = await api.get('/dashboard/overview', {
        params: { _ts: Date.now() },
      })
      return data
    },
  })
}
