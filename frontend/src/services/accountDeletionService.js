import api from './api'

export async function getMyAccountDeletionRequest(signal) {
  const { data } = await api.get('/account-deletion-requests/my-request', {
    signal,
  })
  return data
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
  return data
}

export async function cancelAccountDeletionRequest(requestId) {
  const { data } = await api.post(
    `/account-deletion-requests/${requestId}/cancel`
  )
  return data
}
