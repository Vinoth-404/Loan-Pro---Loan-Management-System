import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, Eye, RefreshCw, Search, Wallet, X } from 'lucide-react'
import AdminLayout from '../dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import StatusBanner from '../ui/StatusBanner'
import { useCustomerPortalBundle } from '../../hooks/useCustomerPortalBundle'
import { extractApiError } from '../../services/api'
import { downloadLoanStatementPdf } from '../../services/loanService'
import {
  enrichCustomerLoans,
  getKolkataTodayYmd,
} from '../../utils/customerPortalData'
import {
  formatLoanDate,
  getLoanStatusBadgeClass,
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
  const [downloadingId, setDownloadingId] = useState(null)
  const [banner, setBanner] = useState(null)
  const todayYmd = getKolkataTodayYmd()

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

  const handleDownloadStatement = async (loan) => {
    if (downloadingId) return
    setDownloadingId(loan.id)
    setBanner(null)
    try {
      await downloadLoanStatementPdf(loan.id, loan.loanCode)
    } catch (err) {
      setBanner({
        tone: 'error',
        title: 'Download Failed',
        message: extractApiError(err, 'Unable to download loan statement PDF.'),
      })
    } finally {
      setDownloadingId(null)
    }
  }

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

        {banner ? (
          <StatusBanner
            tone={banner.tone}
            title={banner.title}
            message={banner.message}
          />
        ) : null}

        <section className={APP_UI.sectionCard}>
          <div className="border-b border-[#E5E7EB] p-4">
            <div className={APP_UI.filterBar}>
              <div className="relative flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search loan number, type, status..."
                  className={APP_UI.filterSearch}
                />
                {searchInput ? (
                  <button
                    type="button"
                    onClick={() => setSearchInput('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#111111]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              <div className={APP_UI.filterGroup}>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter loans by status"
                  className={APP_UI.filterControl}
                >
                  <option value="all">All Statuses</option>
                  {LOAN_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {isLoading && !bundle ? (
            <AppLoadingState message="Loading your loans..." />
          ) : errorMessage && !bundle ? (
            <AppErrorState message={errorMessage} onRetry={refresh} />
          ) : filteredLoans.length === 0 ? (
            <AppEmptyState
              icon={Wallet}
              message={
                hasFilters
                  ? 'No loans match the selected filters.'
                  : 'No loan accounts found.'
              }
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className={APP_UI.table}>
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>Loan Number</th>
                      <th className={APP_UI.tableHeadCell}>Loan Type</th>
                      <th className={APP_UI.tableHeadCellRight}>Principal</th>
                      <th className={APP_UI.tableHeadCell}>Interest Rate</th>
                      <th className={APP_UI.tableHeadCell}>Start Date</th>
                      <th className={APP_UI.tableHeadCell}>End Date</th>
                      <th className={APP_UI.tableHeadCell}>Frequency</th>
                      <th className={APP_UI.tableHeadCellRight}>Total Repaid</th>
                      <th className={APP_UI.tableHeadCellRight}>Outstanding</th>
                      <th className={APP_UI.tableHeadCell}>Status</th>
                      <th className={APP_UI.tableHeadCellRight}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {filteredLoans.map((loan) => (
                      <tr key={loan.id} className={APP_UI.tableBodyRow}>
                        <td className="px-4 py-3 font-mono font-semibold text-[#111111]">
                          {loan.loanCode}
                        </td>
                        <td className={APP_UI.tableCell}>
                          {loan.loanTypeName || '—'}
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
                        <td className={APP_UI.tableCell}>
                          {loan.maturityDate ? formatLoanDate(loan.maturityDate) : '—'}
                        </td>
                        <td className={APP_UI.tableCell}>
                          {loan.repaymentFrequencyName || loan.repaymentFrequencyCode || '—'}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {INR_FORMATTER.format(loan.totalPaid || 0)}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {INR_FORMATTER.format(loan.outstandingAmount || 0)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getLoanStatusBadgeClass(
                              loan.status,
                            )}`}
                          >
                            {loan.status}
                          </span>
                        </td>
                        <td className={APP_UI.tableCellActions}>
                          <div className={APP_UI.tableActionsWrap}>
                            <button
                              type="button"
                              onClick={() => navigate(`/dashboard/loans/${loan.id}`)}
                              className={APP_UI.rowBtn}
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              Details
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadStatement(loan)}
                              disabled={downloadingId === loan.id}
                              className={APP_UI.rowBtn}
                              title="Download Loan Statement PDF"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              Statement
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className={APP_UI.mobileCardList}>
                {filteredLoans.map((loan) => (
                  <div key={loan.id} className={APP_UI.mobileCardItem}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-sm font-semibold text-[#111111]">
                          {loan.loanCode}
                        </p>
                        <p className="text-xs text-[#6B7280]">
                          {loan.loanTypeName} &middot;{' '}
                          {loan.repaymentFrequencyName || loan.repaymentFrequencyCode}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getLoanStatusBadgeClass(
                          loan.status,
                        )}`}
                      >
                        {loan.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <p className="text-[#6B7280]">Principal</p>
                        <p className="font-semibold tabular-nums text-[#111111]">
                          {INR_FORMATTER.format(loan.principalAmount)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[#6B7280]">Outstanding</p>
                        <p className="font-semibold tabular-nums text-[#111111]">
                          {INR_FORMATTER.format(loan.outstandingAmount || 0)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#6B7280]">Total Repaid</p>
                        <p className="tabular-nums text-[#111111]">
                          {INR_FORMATTER.format(loan.totalPaid || 0)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[#6B7280]">Period</p>
                        <p className="tabular-nums text-[#111111]">
                          {formatLoanDate(loan.loanStartDate)} –{' '}
                          {loan.maturityDate ? formatLoanDate(loan.maturityDate) : '—'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => navigate(`/dashboard/loans/${loan.id}`)}
                        className={APP_UI.rowBtn}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        View Details
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadStatement(loan)}
                        disabled={downloadingId === loan.id}
                        className={APP_UI.rowBtn}
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Statement PDF
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </AdminLayout>
  )
}
