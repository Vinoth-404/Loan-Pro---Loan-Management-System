import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, Download, RefreshCw } from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useCustomerPortalBundle } from '../hooks/useCustomerPortalBundle'
import { extractApiError } from '../services/api'
import { downloadLoanStatementPdf } from '../services/loanService'
import {
  buildCustomerInstallmentQueue,
  getKolkataTodayYmd,
} from '../utils/customerPortalData'
import { formatLoanDate, INR_FORMATTER } from '../utils/loanFormat'

const STATUS_FILTERS = ['All', 'Upcoming', 'Paid', 'Partially Paid', 'Overdue']

function getEmiStatusBadgeClass(status, isDueToday = false) {
  if (status === 'Paid') return 'bg-[#111111] text-white'
  if (status === 'Overdue') return 'border border-[#111111] bg-white font-semibold text-[#111111]'
  if (status === 'Partially Paid') return 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#111111]'
  if (isDueToday) return 'border border-[#111111] bg-[#FAFAFA] font-semibold text-[#111111]'
  return 'border border-[#E5E7EB] bg-[#FAFAFA] text-[#4B5563]'
}

export default function CustomerEmiSchedulePage() {
  const { bundle, isLoading, errorMessage, refresh } = useCustomerPortalBundle(
    'Unable to load your EMI schedule.',
  )
  const [selectedLoanId, setSelectedLoanId] = useState('all')
  const [selectedStatus, setSelectedStatus] = useState('All')
  const [downloadingLoanId, setDownloadingLoanId] = useState(null)
  const [banner, setBanner] = useState(null)

  const todayYmd = getKolkataTodayYmd()

  const loans = useMemo(
    () =>
      (bundle?.loans || []).filter((loan) =>
        ['Active', 'Closed'].includes(loan.status),
      ),
    [bundle?.loans],
  )

  const allInstallments = useMemo(() => {
    const raw = buildCustomerInstallmentQueue(
      bundle?.loanDetailsList || [],
      todayYmd,
      bundle?.collectionsOverview?.items || [],
    )
    return raw.filter((item) => item.status !== 'Waived')
  }, [bundle, todayYmd])

  const filteredInstallments = useMemo(() => {
    return allInstallments.filter((item) => {
      if (selectedLoanId !== 'all' && Number(item.loanId) !== Number(selectedLoanId)) {
        return false
      }
      if (selectedStatus !== 'All' && item.status !== selectedStatus) {
        return false
      }
      return true
    })
  }, [allInstallments, selectedLoanId, selectedStatus])

  const statusCounts = useMemo(() => {
    const base =
      selectedLoanId === 'all'
        ? allInstallments
        : allInstallments.filter((i) => Number(i.loanId) === Number(selectedLoanId))
    return {
      All: base.length,
      Upcoming: base.filter((i) => i.status === 'Upcoming').length,
      Paid: base.filter((i) => i.status === 'Paid').length,
      'Partially Paid': base.filter((i) => i.status === 'Partially Paid').length,
      Overdue: base.filter((i) => i.status === 'Overdue').length,
    }
  }, [allInstallments, selectedLoanId])

  const selectedLoan = useMemo(
    () => loans.find((l) => Number(l.id) === Number(selectedLoanId)) || null,
    [loans, selectedLoanId],
  )

  const handleDownloadStatement = async (loan) => {
    if (!loan || downloadingLoanId) return
    setDownloadingLoanId(loan.id)
    setBanner(null)
    try {
      await downloadLoanStatementPdf(loan.id, loan.loanCode)
    } catch (err) {
      setBanner({
        tone: 'error',
        title: 'Statement Download Failed',
        message: extractApiError(err, 'Unable to download loan statement PDF.'),
      })
    } finally {
      setDownloadingLoanId(null)
    }
  }

  return (
    <AdminLayout title="EMI Schedule">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>EMI Schedule</h2>

          <div className="flex flex-wrap items-center gap-2">
            {selectedLoan ? (
              <button
                type="button"
                onClick={() => handleDownloadStatement(selectedLoan)}
                disabled={downloadingLoanId === selectedLoan.id}
                className={APP_UI.btnSecondary}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {downloadingLoanId === selectedLoan.id
                  ? 'Downloading...'
                  : 'Download Statement (PDF)'}
              </button>
            ) : null}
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
        </div>

        {banner ? (
          <StatusBanner
            tone={banner.tone}
            title={banner.title}
            message={banner.message}
          />
        ) : null}

        {isLoading ? (
          <section className={APP_UI.sectionCard}>
            <AppLoadingState message="Loading your EMI repayment schedule..." />
          </section>
        ) : errorMessage ? (
          <section className={APP_UI.sectionCard}>
            <AppErrorState message={errorMessage} onRetry={refresh} />
          </section>
        ) : (
          <>
            <section className={APP_UI.detailSectionCard}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  {STATUS_FILTERS.map((statusKey) => {
                    const active = selectedStatus === statusKey
                    return (
                      <button
                        key={statusKey}
                        type="button"
                        onClick={() => setSelectedStatus(statusKey)}
                        className={active ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive}
                      >
                        <span>{statusKey}</span>
                        <span className="tabular-nums opacity-75">
                          ({statusCounts[statusKey] ?? 0})
                        </span>
                      </button>
                    )
                  })}
                </div>

                <div className="flex items-center gap-2">
                  <label
                    htmlFor="emi-loan-filter"
                    className="text-xs font-medium text-[#6B7280]"
                  >
                    Loan
                  </label>
                  <select
                    id="emi-loan-filter"
                    value={selectedLoanId}
                    onChange={(e) => setSelectedLoanId(e.target.value)}
                    className={APP_UI.filterSelectAuto}
                  >
                    <option value="all">All Loans ({loans.length})</option>
                    {loans.map((loan) => (
                      <option key={loan.id} value={loan.id}>
                        {loan.loanCode} · {loan.loanTypeName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </section>

            <section className={APP_UI.sectionCard}>
              {filteredInstallments.length === 0 ? (
                <AppEmptyState
                  icon={CalendarDays}
                  message="No EMI installments match the selected filter."
                />
              ) : (
                <>
                  <div className="hidden overflow-x-auto md:block">
                    <table className={APP_UI.table}>
                      <thead>
                        <tr className={APP_UI.tableHeadRow}>
                          <th className={APP_UI.tableHeadCell}>Loan</th>
                          <th className={APP_UI.tableHeadCellCenter}>Installment #</th>
                          <th className={APP_UI.tableHeadCell}>Due Date</th>
                          <th className={APP_UI.tableHeadCellRight}>Principal</th>
                          <th className={APP_UI.tableHeadCellRight}>Interest</th>
                          <th className={APP_UI.tableHeadCellRight}>Total EMI</th>
                          <th className={APP_UI.tableHeadCellRight}>Paid Amount</th>
                          <th className={APP_UI.tableHeadCellRight}>Remaining</th>
                          <th className={APP_UI.tableHeadCell}>Status</th>
                        </tr>
                      </thead>
                      <tbody className={APP_UI.tableBody}>
                        {filteredInstallments.map((item) => (
                          <tr key={item.key} className={APP_UI.tableBodyRow}>
                            <td className="px-4 py-3">
                              <Link
                                to={`/dashboard/loans/${item.loanId}`}
                                className="font-mono text-xs font-semibold text-[#111111] hover:underline"
                              >
                                {item.loanCode}
                              </Link>
                            </td>
                            <td className="px-4 py-3 text-center font-medium tabular-nums text-[#111111]">
                              #{item.installmentNumber}
                            </td>
                            <td className={APP_UI.tableCell}>
                              <span className="tabular-nums">
                                {formatLoanDate(item.dueDate)}
                              </span>
                              {item.isDueToday ? (
                                <span className="ml-2 rounded bg-[#111111] px-1.5 py-0.5 text-[10px] font-medium text-white">
                                  Today
                                </span>
                              ) : null}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(item.principalDue)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(item.interestDue)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(item.installmentAmount)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(item.paidAmount)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {INR_FORMATTER.format(item.remainingAmount)}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getEmiStatusBadgeClass(
                                  item.status,
                                  item.isDueToday,
                                )}`}
                              >
                                {item.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className={APP_UI.mobileCardList}>
                    {filteredInstallments.map((item) => (
                      <div key={item.key} className={APP_UI.mobileCardItem}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Link
                              to={`/dashboard/loans/${item.loanId}`}
                              className="font-mono text-xs font-semibold text-[#111111] underline"
                            >
                              {item.loanCode}
                            </Link>
                            <span className="text-xs font-medium text-[#6B7280]">
                              EMI #{item.installmentNumber}
                            </span>
                          </div>
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getEmiStatusBadgeClass(
                              item.status,
                              item.isDueToday,
                            )}`}
                          >
                            {item.status}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <p className="text-[#6B7280]">Due Date</p>
                            <p className="font-medium text-[#111111]">
                              {formatLoanDate(item.dueDate)}
                              {item.isDueToday ? ' (Today)' : ''}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[#6B7280]">Total EMI</p>
                            <p className="font-semibold tabular-nums text-[#111111]">
                              {INR_FORMATTER.format(item.installmentAmount)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[#6B7280]">Principal / Interest</p>
                            <p className="tabular-nums text-[#111111]">
                              {INR_FORMATTER.format(item.principalDue)} /{' '}
                              {INR_FORMATTER.format(item.interestDue)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[#6B7280]">Paid / Remaining</p>
                            <p className="tabular-nums text-[#111111]">
                              {INR_FORMATTER.format(item.paidAmount)} /{' '}
                              <strong>
                                {INR_FORMATTER.format(item.remainingAmount)}
                              </strong>
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          </>
        )}
      </div>
    </AdminLayout>
  )
}
