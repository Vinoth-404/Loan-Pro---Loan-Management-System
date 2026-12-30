import api from './api'
import { emitNotificationChange } from './notificationService'
import {
  buildCacheKey,
  cachedQuery,
  invalidateCachePrefixes,
} from '../utils/queryCache'

function invalidateSupportCache() {
  invalidateCachePrefixes('tenant', ['support'])
}

export function getSupportRequests(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('support:list', params),
    staleTimeMs: 10_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/support', { params })
      return data
    },
  })
}

export async function createSupportRequest(payload) {
  const { data } = await api.post('/support', payload)
  invalidateSupportCache()
  return data
}

export async function updateSupportRequest(requestId, payload) {
  const { data } = await api.patch(`/support/${requestId}`, payload)
  invalidateSupportCache()
  emitNotificationChange()
  return data
}
