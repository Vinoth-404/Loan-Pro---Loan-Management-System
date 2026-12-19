import {
  getCollectionsOverview,
  getOverdueInstallments,
  getPaymentHistory,
} from './collectionService'
import { getCustomerProfile, listCustomers } from './customerService'
import { getLoanDetails, listLoans } from './loanService'

export async function fetchCollectorPortalBundle(signal) {
  const [
    customersRes,
    activeLoansRes,
    recentLoansRes,
    collectionsAllRes,
    overdueRes,
    paymentsRes,
  ] = await Promise.all([
    listCustomers({ page: 1, limit: 25 }, signal),
    listLoans({ status: 'Active', page: 1, limit: 1 }, signal),
    listLoans({ page: 1, limit: 25 }, signal),
    getCollectionsOverview({ frequency: 'ALL', page: 1, limit: 50 }, signal),
    getOverdueInstallments({ page: 1, limit: 50 }, signal),
    getPaymentHistory({ frequency: 'ALL', page: 1, limit: 15 }, signal),
  ])

  return {
    customersSummary: customersRes?.summary || null,
    customersItems: Array.isArray(customersRes?.items) ? customersRes.items : [],
    activeLoansTotal: Number(activeLoansRes?.pagination?.total || 0),
    loansItems: Array.isArray(recentLoansRes?.items) ? recentLoansRes.items : [],
    collectionsOverview: collectionsAllRes || null,
    overdueData: overdueRes || null,
    recentPayments: Array.isArray(paymentsRes?.items) ? paymentsRes.items : [],
  }
}

async function mapInBatches(items, batchSize, mapper, signal) {
  const results = []
  for (let i = 0; i < items.length; i += batchSize) {
    if (signal?.aborted) break
    const chunk = items.slice(i, i + batchSize)
    const settled = await Promise.all(
      chunk.map((item) =>
        mapper(item).catch((error) => {
          if (error?.name === 'CanceledError' || error?.name === 'AbortError') {
            throw error
          }
          return null
        }),
      ),
    )
    for (const entry of settled) {
      if (entry) results.push(entry)
    }
  }
  return results
}

/**
 * Fetches assigned customers and loans for the authenticated Collector along
 * with their existing audit logs so assignment notifications only come from
 * verified Admin assignment events (no collection/payment/overdue APIs).
 */
export async function fetchCollectorAssignmentNotifications(
  collectorUserId,
  signal,
) {
  const uid = Number(collectorUserId)
  if (!Number.isFinite(uid) || uid <= 0) {
    return { customerProfiles: [], loanDetailsList: [] }
  }

  const [customersRes, loansRes] = await Promise.all([
    listCustomers({ page: 1, limit: 100 }, signal),
    listLoans({ page: 1, limit: 100 }, signal),
  ])

  const assignedCustomers = (
    Array.isArray(customersRes?.items) ? customersRes.items : []
  ).filter((cust) => Number(cust?.assignedCollectorId) === uid)

  const assignedLoans = (
    Array.isArray(loansRes?.items) ? loansRes.items : []
  ).filter((loan) => Number(loan?.assignedCollectorId) === uid)

  const [customerProfiles, loanDetailsList] = await Promise.all([
    mapInBatches(
      assignedCustomers,
      5,
      (cust) => getCustomerProfile(cust.id, signal),
      signal,
    ),
    mapInBatches(
      assignedLoans,
      5,
      (loan) => getLoanDetails(loan.id, signal),
      signal,
    ),
  ])

  return {
    customerProfiles,
    loanDetailsList,
  }
}
