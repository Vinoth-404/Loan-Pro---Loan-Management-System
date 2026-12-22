import api from './api'
import {
  buildCacheKey,
  cachedQuery,
  invalidateCachePrefixes,
} from '../utils/queryCache'

function invalidateAccountsRelated() {
  invalidateCachePrefixes('tenant', ['accounts', 'reports', 'dashboard'])
}

export function getAccountsOverview(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'accounts:overview',
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/accounts/overview')
      return data
    },
  })
}

export function getAccountTransactions(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('accounts:transactions', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/accounts/transactions', { params })
      return data
    },
  })
}

export function getProfitLossReport(params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('accounts:profit-loss', params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/accounts/profit-loss', { params })
      return data
    },
  })
}

export async function recordAccountIncome(payload) {
  const { data } = await api.post('/accounts/income', payload)
  invalidateAccountsRelated()
  return data
}

export async function recordAccountExpense(payload) {
  const { data } = await api.post('/accounts/expenses', payload)
  invalidateAccountsRelated()
  return data
}
