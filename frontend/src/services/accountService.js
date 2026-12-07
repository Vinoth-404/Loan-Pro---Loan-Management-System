import api from './api'

export async function getAccountsOverview(signal) {
  const { data } = await api.get('/accounts/overview', { signal })
  return data
}

export async function getAccountTransactions(params = {}, signal) {
  const { data } = await api.get('/accounts/transactions', { params, signal })
  return data
}

export async function getProfitLossReport(params = {}, signal) {
  const { data } = await api.get('/accounts/profit-loss', { params, signal })
  return data
}

export async function getCashAndBank(params = {}, signal) {
  const { data } = await api.get('/accounts/cash-bank', { params, signal })
  return data
}

export async function recordAccountIncome(payload) {
  const { data } = await api.post('/accounts/income', payload)
  return data
}

export async function recordAccountExpense(payload) {
  const { data } = await api.post('/accounts/expenses', payload)
  return data
}

export async function createFinancialAccount(payload) {
  const { data } = await api.post('/accounts/cash-bank/accounts', payload)
  return data
}

export async function depositToAccount(payload) {
  const { data } = await api.post('/accounts/cash-bank/deposit', payload)
  return data
}

export async function withdrawFromAccount(payload) {
  const { data } = await api.post('/accounts/cash-bank/withdraw', payload)
  return data
}

export async function transferBetweenAccounts(payload) {
  const { data } = await api.post('/accounts/cash-bank/transfer', payload)
  return data
}
