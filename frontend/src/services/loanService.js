import api from './api'
import { emitNotificationChange } from './notificationService'
import {
  buildCacheKey,
  cachedQuery,
  invalidateCachePrefixes,
} from '../utils/queryCache'

function invalidateLoanRelated() {
  invalidateCachePrefixes('tenant', [
    'loans',
    'dashboard',
    'collections',
    'accounts',
    'reports',
    'customers',
  ])
  emitNotificationChange()
}

export function getLoanMeta(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'loans:meta',
    staleTimeMs: 45_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/loans/meta')
      return data
    },
  })
}

export function searchLoanCustomers(search = '', signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('loans:customers', { search }),
    staleTimeMs: 20_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/loans/customers', {
        params: { search },
      })
      return data.items || []
    },
  })
}

export async function previewLoanSchedule(payload, signal) {
  const { data } = await api.post('/loans/preview-schedule', payload, {
    signal,
  })
  return data
}

export function listLoans(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('loans:list', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/loans', { params })
      return data
    },
  })
}

export function getLoanDetails(loanId, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: `loans:detail/${loanId}`,
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get(`/loans/${loanId}`)
      return data
    },
  })
}

export async function downloadLoanStatementPdf(loanId, loanCode = '') {
  const response = await api.get(`/loans/${loanId}/statement/pdf`, {
    responseType: 'blob',
  })
  const blobUrl = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  const safeName = String(loanCode || `Loan_${loanId}`).replace(/[^a-zA-Z0-9_-]/g, '_')
  link.href = blobUrl
  link.download = `Loan_Statement_${safeName}.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(blobUrl)
}

export async function createLoan(payload) {
  const { data } = await api.post('/loans', payload)
  invalidateLoanRelated()
  return data
}

export async function updateLoanDraft(loanId, payload) {
  const { data } = await api.put(`/loans/${loanId}`, payload)
  invalidateLoanRelated()
  return data
}

export async function submitLoan(loanId) {
  const { data } = await api.post(`/loans/${loanId}/submit`)
  invalidateLoanRelated()
  return data
}

export async function approveLoan(loanId, remarks = '') {
  const { data } = await api.post(`/loans/${loanId}/approve`, { remarks })
  invalidateLoanRelated()
  return data
}

export async function rejectLoan(loanId, rejectionReason) {
  const { data } = await api.post(`/loans/${loanId}/reject`, {
    rejectionReason,
  })
  invalidateLoanRelated()
  return data
}

export async function cancelLoan(loanId, cancellationReason) {
  const { data } = await api.post(`/loans/${loanId}/cancel`, {
    cancellationReason,
  })
  invalidateLoanRelated()
  return data
}

export async function moveLoanToDisbursementPending(loanId) {
  const { data } = await api.post(`/loans/${loanId}/disbursement-pending`)
  invalidateLoanRelated()
  return data
}

export async function disburseLoan(loanId, payload) {
  const { data } = await api.post(`/loans/${loanId}/disburse`, payload)
  invalidateLoanRelated()
  return data
}

export async function activateLoan(loanId) {
  const { data } = await api.post(`/loans/${loanId}/activate`)
  invalidateLoanRelated()
  return data
}

export async function addLoanCollateral(loanId, payload) {
  const { data } = await api.post(`/loans/${loanId}/collaterals`, payload)
  invalidateLoanRelated()
  return data
}

export async function verifyLoanCollateral(loanId, collateralId, verificationStatus) {
  const { data } = await api.patch(
    `/loans/${loanId}/collaterals/${collateralId}/verify`,
    { verificationStatus },
  )
  invalidateLoanRelated()
  return data
}

export async function fetchCollateralFileBlob(loanId, collateralId) {
  const response = await api.get(
    `/loans/${loanId}/collaterals/${collateralId}/file`,
    { responseType: 'blob' },
  )
  return response.data
}

export async function fetchDisbursementProofBlob(loanId) {
  const response = await api.get(`/loans/${loanId}/disbursement/proof`, {
    responseType: 'blob',
  })
  return response.data
}

export async function applyLoanCorrection(loanId, payload) {
  const { data } = await api.post(`/loans/${loanId}/correction`, payload)
  invalidateLoanRelated()
  return data
}

export async function assignLoanCollector(loanId, payload) {
  const { data } = await api.patch(`/loans/${loanId}/collector`, payload)
  invalidateLoanRelated()
  return data
}
