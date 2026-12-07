import api from './api'

export async function getCollectionsOverview(params = {}, signal) {
  const { data } = await api.get('/collections', { params, signal })
  return data
}

export async function getOverdueInstallments(params = {}, signal) {
  const { data } = await api.get('/collections/overdue', { params, signal })
  return data
}

export async function getPaymentHistory(params = {}, signal) {
  const { data } = await api.get('/collections/payments', { params, signal })
  return data
}

export async function getPaymentReceipt(receiptId, signal) {
  const { data } = await api.get(`/collections/payments/${receiptId}/receipt`, {
    signal,
  })
  return data
}

export async function recordCollectionPayment(payload) {
  const { data } = await api.post('/collections/payments', payload)
  return data
}

export async function assignLoanCollector(loanId, payload) {
  const { data } = await api.patch(`/collections/loans/${loanId}/collector`, payload)
  return data
}
