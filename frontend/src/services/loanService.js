import api from './api'

export async function getLoanMeta(signal) {
  const { data } = await api.get('/loans/meta', { signal })
  return data
}

export async function searchLoanCustomers(search = '', signal) {
  const { data } = await api.get('/loans/customers', {
    params: { search },
    signal,
  })
  return data.items || []
}

export async function previewLoanSchedule(payload, signal) {
  const { data } = await api.post('/loans/preview-schedule', payload, {
    signal,
  })
  return data
}

export async function listLoans(params = {}, signal) {
  const { data } = await api.get('/loans', { params, signal })
  return data
}

export async function getLoanDetails(loanId, signal) {
  const { data } = await api.get(`/loans/${loanId}`, { signal })
  return data
}

export async function createLoan(payload) {
  const { data } = await api.post('/loans', payload)
  return data
}

export async function updateLoanDraft(loanId, payload) {
  const { data } = await api.put(`/loans/${loanId}`, payload)
  return data
}

export async function submitLoan(loanId) {
  const { data } = await api.post(`/loans/${loanId}/submit`)
  return data
}

export async function approveLoan(loanId, remarks = '') {
  const { data } = await api.post(`/loans/${loanId}/approve`, { remarks })
  return data
}

export async function rejectLoan(loanId, rejectionReason) {
  const { data } = await api.post(`/loans/${loanId}/reject`, {
    rejectionReason,
  })
  return data
}

export async function cancelLoan(loanId, cancellationReason) {
  const { data } = await api.post(`/loans/${loanId}/cancel`, {
    cancellationReason,
  })
  return data
}

export async function moveLoanToDisbursementPending(loanId) {
  const { data } = await api.post(`/loans/${loanId}/disbursement-pending`)
  return data
}

export async function disburseLoan(loanId, payload) {
  const { data } = await api.post(`/loans/${loanId}/disburse`, payload)
  return data
}

export async function activateLoan(loanId) {
  const { data } = await api.post(`/loans/${loanId}/activate`)
  return data
}

export async function addLoanCollateral(loanId, payload) {
  const { data } = await api.post(`/loans/${loanId}/collaterals`, payload)
  return data
}

export async function verifyLoanCollateral(loanId, collateralId, verificationStatus) {
  const { data } = await api.patch(
    `/loans/${loanId}/collaterals/${collateralId}/verify`,
    { verificationStatus },
  )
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
  return data
}

export async function assignLoanCollector(loanId, payload) {
  const { data } = await api.patch(`/loans/${loanId}/collector`, payload)
  return data
}
