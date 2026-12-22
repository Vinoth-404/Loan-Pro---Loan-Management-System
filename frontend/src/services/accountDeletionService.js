import api from './api'
import { cachedQuery, invalidateCachePrefixes } from '../utils/queryCache'

export function getMyAccountDeletionRequest(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'deletion-requests:my-request',
    staleTimeMs: 20_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/account-deletion-requests/my-request')
      return data
    },
  })
}

export async function submitAccountDeletionRequest({
  currentPassword,
  reason,
  confirmAcknowledged,
}) {
  const { data } = await api.post('/account-deletion-requests', {
    currentPassword,
    reason,
    confirmAcknowledged: Boolean(confirmAcknowledged),
  })
  invalidateCachePrefixes('tenant', ['deletion-requests'])
  return data
}

export async function cancelAccountDeletionRequest(requestId) {
  const { data } = await api.post(
    `/account-deletion-requests/${requestId}/cancel`
  )
  invalidateCachePrefixes('tenant', ['deletion-requests'])
  return data
}
