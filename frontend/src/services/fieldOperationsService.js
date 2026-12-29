import api from './api'

export async function getFieldVisits(params = {}, signal) {
  const { data } = await api.get('/field-operations/visits', { params, signal })
  return data
}

export async function createFieldVisit(payload) {
  const { data } = await api.post('/field-operations/visits', payload)
  return data
}

export async function completeFieldVisitFollowUp(visitId, payload = {}) {
  const { data } = await api.patch(
    `/field-operations/visits/${visitId}/complete-followup`,
    payload
  )
  return data
}

export async function getPromisesToPay(params = {}, signal) {
  const { data } = await api.get('/field-operations/promises', { params, signal })
  return data
}

export async function createPromiseToPay(payload) {
  const { data } = await api.post('/field-operations/promises', payload)
  return data
}

export async function cancelPromiseToPay(promiseId, payload = {}) {
  const { data } = await api.patch(
    `/field-operations/promises/${promiseId}/cancel`,
    payload
  )
  return data
}

export async function getCollectorTargets(params = {}, signal) {
  const { data } = await api.get('/field-operations/targets', { params, signal })
  return data
}

export async function setCollectorTarget(payload) {
  const { data } = await api.post('/field-operations/targets', payload)
  return data
}

export async function getFieldPerformanceOverview(params = {}, signal) {
  const { data } = await api.get('/field-operations/performance/overview', {
    params,
    signal,
  })
  return data
}

export async function getFieldPerformanceReport(params = {}, signal) {
  const { data } = await api.get('/field-operations/performance/report', {
    params,
    signal,
  })
  return data
}

export async function getSettlementPreview(params = {}, signal) {
  const { data } = await api.get('/field-operations/settlements/preview', {
    params,
    signal,
  })
  return data
}

export async function getSettlements(params = {}, signal) {
  const { data } = await api.get('/field-operations/settlements', { params, signal })
  return data
}

export async function getSettlementDetails(settlementId, signal) {
  const { data } = await api.get(`/field-operations/settlements/${settlementId}`, {
    signal,
  })
  return data
}

export async function saveOrSubmitSettlement(payload) {
  const { data } = await api.post('/field-operations/settlements', payload)
  return data
}

export async function reviewSettlement(settlementId, payload) {
  const { data } = await api.patch(
    `/field-operations/settlements/${settlementId}/review`,
    payload
  )
  return data
}

export async function adjustApprovedSettlement(settlementId, payload) {
  const { data } = await api.patch(
    `/field-operations/settlements/${settlementId}/adjust`,
    payload
  )
  return data
}
