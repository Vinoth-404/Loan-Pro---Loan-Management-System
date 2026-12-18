import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, RefreshCw, Search, Wallet, X } from 'lucide-react'
import AdminLayout from '../dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import { useCustomerPortalBundle } from '../../hooks/useCustomerPortalBundle'
import {
  enrichCustomerLoans,
  getLocalTodayYmd,
} from '../../utils/customerPortalData'
import {
  formatLoanDate,
  INR_FORMATTER,
  LOAN_STATUS_OPTIONS,
} from '../../utils/loanFormat'

export default function CustomerLoansView() {
  const navigate = useNavigate()
  const { bundle, isLoading, errorMessage, refresh } = useCustomerPortalBundle(
    'Unable to load your loan accounts.',
  )
  const [searchInput, setSearchInput] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const todayYmd = getLocalTodayYmd()

  const enrichedLoans = useMemo(() => {
    if (!bundle) return []
    return enrichCustomerLoans(bundle.loans, bundle.loanDetailsList, todayYmd)
  }, [bundle, todayYmd])

  const filteredLoans = useMemo(() => {
    const q = searchInput.trim().toLowerCase()
    return enrichedLoans.filter((loan) => {
      if (statusFilter !== 'all' && loan.status !== statusFilter) return false
      if (!q) return true
      return (
        String(loan.loanCode || '').toLowerCase().includes(q) ||
        String(loan.loanTypeName || '').toLowerCase().includes(q) ||
        String(loan.status || '').toLowerCase().includes(q)
      )
    })
  }, [enrichedLoans, searchInput, statusFilter])

  const hasFilters = Boolean(searchInput.trim()) || statusFilter !== 'all'

  return (
    <AdminLayout title="My Loans">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>My Loans</h2>
          <button
            type="button"
            onClick={refresh}
            disabled={isLoading}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        <div className={APP_UI.filterBar}>
          <div className="relative w-full min-w-[200px] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search my loans"
              placeholder="Search by Loan ID, type, or status..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className={APP_UI.filterSearch}
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchInput('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111111]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className={APP_UI.filterGroup}>
            <select
              aria-label="Filter by Loan Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Statuses</option>
              {LOAN_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            {hasFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('')
                  setStatusFilter('all')
                }}
                className={APP_UI.filterReset}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </button>
            ) : null}
          </div>
        </div>

        <section className={APP_UI.sectionCard}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-left">
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th className={APP_UI.tableHeadCell}>Loan ID</th>
                  <th className={APP_UI.tableHeadCellRight}>Principal Amount</th>
                  <th className={APP_UI.tableHeadCell}>Interest</th>
                  <th className={APP_UI.tableHeadCell}>Start Date</th>
                  <th className={APP_UI.tableHeadCellCenter}>Installments</th>
                  <th className={APP_UI.tableHeadCellRight}>Paid / Remaining</th>
                  <th className={APP_UI.tableHeadCellRight}>Outstanding</th>
                  <th className={APP_UI.tableHeadCell}>Next Due Date</th>
                  <th className={APP_UI.tableHeadCell}>Status</th>
                  <th className={APP_UI.tableHeadCellRight}>Actions</th>
                </tr>
              </thead>
              <tbody className={APP_UI.tableBody}>
                {isLoading && !bundle ? (
                  <tr>
                    <td colSpan={10} className="p-0">
                      <AppLoadingState message="Loading your loans..." />
                    </td>
                  </tr>
                ) : errorMessage && !bundle ? (
                  <tr>
                    <td colSpan={10} className="p-0">
                      <AppErrorState message={errorMessage} onRetry={refresh} />
                    </td>
                  </tr>
                ) : filteredLoans.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="p-0">
                      <AppEmptyState
                        icon={Wallet}
                        message={
                          hasFilters
                            ? 'No loans match the selected filters.'
                            : 'No loan accounts found.'
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  filteredLoans.map((loan) => (
                    <tr key={loan.id} className={APP_UI.tableBodyRow}>
                      <td className="px-4 py-3 font-mono font-semibold text-[#111111]">
                        {loan.loanCode}
                      </td>
                      <td className={APP_UI.tableCellAmount}>
                        {INR_FORMATTER.format(loan.principalAmount)}
                      </td>
                      <td className={APP_UI.tableCell}>
                        {loan.interestRate}% ({loan.interestTypeName || loan.interestType})
                      </td>
                      <td className={APP_UI.tableCell}>
                        {formatLoanDate(loan.loanStartDate)}
                      </td>
                      <td className="px-4 py-3 text-center tabular-nums text-[#111111]">
                        {loan.totalInstallments}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-[#4B5563]">
                        {loan.paidInstallments} paid · {loan.remainingInstallments} left
                      </td>
                      <td className={APP_UI.tableCellAmount}>
                        {INR_FORMATTER.format(loan.outstandingAmount)}
                      </td>
                      <td className={APP_UI.tableCell}>
                        {loan.nextDueDate ? formatLoanDate(loan.nextDueDate) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
                          {loan.status}
                        </span>
                      </td>
                      <td className={APP_UI.tableCellActions}>
                        <button
                          type="button"
                          onClick={() => navigate(`/dashboard/loans/${loan.id}`)}
                          className={APP_UI.rowBtn}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AdminLayout>
  )
}
