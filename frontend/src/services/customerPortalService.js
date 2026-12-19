import {
  getCollectionsOverview,
  getOverdueInstallments,
  getPaymentHistory,
} from './collectionService'
import { getOwnCustomerProfile } from './customerService'
import { getLoanDetails, listLoans } from './loanService'

export async function fetchCustomerPortalBundle(signal) {
  const [profileData, loansRes, collectionsRes, overdueRes, paymentsRes] =
    await Promise.all([
      getOwnCustomerProfile(signal),
      listLoans({ page: 1, limit: 100 }, signal),
      getCollectionsOverview({ frequency: 'ALL', page: 1, limit: 50 }, signal),
      getOverdueInstallments({ page: 1, limit: 50 }, signal),
      getPaymentHistory({ frequency: 'ALL', page: 1, limit: 50 }, signal),
    ])

  const loans = Array.isArray(loansRes?.items) ? loansRes.items : []
  const prioritizedLoans = [...loans]
    .sort((a, b) => (a.status === 'Active' ? 0 : 1) - (b.status === 'Active' ? 0 : 1))
    .slice(0, 50)
  const loanDetailsList = await Promise.all(
    prioritizedLoans.map((loan) =>
      getLoanDetails(loan.id, signal).catch(() => null),
    ),
  )

  return {
    profileData,
    loans,
    loanDetailsList: loanDetailsList.filter(Boolean),
    collectionsData: collectionsRes || null,
    overdueData: overdueRes || null,
    payments: Array.isArray(paymentsRes?.items) ? paymentsRes.items : [],
  }
}
