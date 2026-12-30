import api from './api'
import { emitNotificationChange } from './notificationService'
import {
  buildCacheKey,
  cachedQuery,
  invalidateCachePrefixes,
} from '../utils/queryCache'

function invalidateCollectionRelated() {
  invalidateCachePrefixes('tenant', [
    'collections',
    'loans',
    'dashboard',
    'reports',
    'accounts',
    'customers',
  ])
  emitNotificationChange()
}

export function getCollectionsOverview(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('collections:overview', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/collections', { params })
      return data
    },
  })
}

export function getOverdueInstallments(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('collections:overdue', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/collections/overdue', { params })
      return data
    },
  })
}

export function getPaymentHistory(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('collections:payments', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/collections/payments', { params })
      return data
    },
  })
}

export function getPaymentReceipt(receiptId, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: `collections:receipt/${receiptId}`,
    staleTimeMs: 60_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get(`/collections/payments/${receiptId}/receipt`)
      return data
    },
  })
}

export async function downloadPaymentReceiptPdf(receiptId, receiptNumber = '') {
  const response = await api.get(`/collections/payments/${receiptId}/receipt/pdf`, {
    responseType: 'blob',
  })
  const blobUrl = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  const safeName = String(receiptNumber || `Receipt_${receiptId}`).replace(/[^a-zA-Z0-9_-]/g, '_')
  link.href = blobUrl
  link.download = `Payment_Receipt_${safeName}.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(blobUrl)
}

export async function recordCollectionPayment(payload) {
  const { data } = await api.post('/collections/payments', payload)
  invalidateCollectionRelated()
  return data
}

export async function assignLoanCollector(loanId, payload) {
  const { data } = await api.patch(`/collections/loans/${loanId}/collector`, payload)
  invalidateCollectionRelated()
  return data
}
