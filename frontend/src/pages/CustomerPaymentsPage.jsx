import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, Eye, FileText, Receipt, RefreshCw, X } from 'lucide-react'
import PaymentReceiptModal from '../components/collections/PaymentReceiptModal'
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
import {
  downloadPaymentReceiptPdf,
  getPaymentHistory,
  getPaymentReceipt,
} from '../services/collectionService'
import { downloadLoanStatementPdf } from '../services/loanService'
import { formatLoanDate, INR_FORMATTER } from '../utils/loanFormat'

export default function CustomerPaymentsPage() {
  const { bundle, isLoading: bundleLoading } = useCustomerPortalBundle(
    'Unable to load loan accounts.',
  )
  const [loanFilter, setLoanFilter] = useState('')
  const [methodFilter, setMethodFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)

  const [historyData, setHistoryData] = useState(null)
  const [initialLoaded, setInitialLoaded] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [banner, setBanner] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const [receiptModal, setReceiptModal] = useState({ open: false, data: null })
  const [downloadingId, setDownloadingId] = useState(null)
  const [downloadingStatementId, setDownloadingStatementId] = useState(null)

  const loans = useMemo(() => bundle?.loans || [], [bundle?.loans])

  const paymentMethodOptions = useMemo(() => {
    const names = new Set(['Cash', 'UPI', 'Bank'])
    for (const p of historyData?.items || []) {
      if (p.paymentMethod) names.add(p.paymentMethod)
    }
    return Array.from(names)
  }, [historyData?.items])

  const refresh = useCallback(() => setRefreshTick((t) => t + 1), [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    getPaymentHistory(
      {
        loanId: loanFilter || undefined,
        paymentMethod: methodFilter || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        page,
        limit: 20,
      },
      controller.signal,
    )
      .then((res) => {
        if (!active) return
        setHistoryData(res)
        setErrorMessage('')
      })
      .catch((err) => {
        if (active && err.name !== 'CanceledError' && err.name !== 'AbortError') {
          setErrorMessage(extractApiError(err, 'Unable to load payment history.'))
        }
      })
      .finally(() => {
        if (active) {
          setInitialLoaded(true)
          setIsLoading(false)
        }
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [loanFilter, methodFilter, dateFrom, dateTo, page, refreshTick])

  const payments = historyData?.items || []
  const pagination = historyData?.pagination || { page: 1, totalPages: 1, total: 0 }
  const hasFilters = Boolean(loanFilter || methodFilter || dateFrom || dateTo)

  const handleOpenReceipt = async (paymentId) => {
    setBanner(null)
    try {
      const res = await getPaymentReceipt(paymentId)
      setReceiptModal({ open: true, data: res.receipt })
    } catch (err) {
      setBanner({
        tone: 'error',
        title: 'Receipt Error',
        message: extractApiError(err, 'Unable to load payment receipt.'),
      })
    }
  }

  const handleDownloadReceiptPdf = async (payment) => {
    if (downloadingId) return
    setDownloadingId(payment.id)
    setBanner(null)
    try {
      await downloadPaymentReceiptPdf(payment.id, payment.receiptNumber)
    } catch (err) {
      setBanner({
        tone: 'error',
        title: 'PDF Download Failed',
        message: extractApiError(err, 'Unable to download receipt PDF.'),
      })
    } finally {
      setDownloadingId(null)
    }
  }

  const handleDownloadLoanStatement = async (loan) => {
    if (downloadingStatementId) return
    setDownloadingStatementId(loan.id)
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
      setDownloadingStatementId(null)
    }
  }

  return (
    <AdminLayout title="Payment History">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Payment History &amp; Receipts</h2>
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

        {/* Filters */}
        <section className={APP_UI.detailSectionCard}>
          <div className={APP_UI.filterBar}>
            <select
              value={loanFilter}
              onChange={(e) => {
                setLoanFilter(e.target.value)
                setPage(1)
              }}
              aria-label="Filter by loan"
              className={APP_UI.filterControl}
            >
              <option value="">All Loans</option>
              {loans.map((loan) => (
                <option key={loan.id} value={loan.id}>
                  {loan.loanCode} ({loan.status})
                </option>
              ))}
            </select>

            <select
              value={methodFilter}
              onChange={(e) => {
                setMethodFilter(e.target.value)
                setPage(1)
              }}
              aria-label="Filter by payment method"
              className={APP_UI.filterSelectAuto}
            >
              <option value="">All Methods</option>
              {paymentMethodOptions.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value)
                setPage(1)
              }}
              aria-label="From date"
              className={APP_UI.filterDate}
            />

            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value)
                setPage(1)
              }}
              aria-label="To date"
              className={APP_UI.filterDate}
            />

            {hasFilters ? (
              <button
                type="button"
                onClick={() => {
                  setLoanFilter('')
                  setMethodFilter('')
                  setDateFrom('')
                  setDateTo('')
                  setPage(1)
                }}
                className={APP_UI.filterReset}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </button>
            ) : null}
          </div>
        </section>

        {/* Payment History Table */}
        <section className={APP_UI.sectionCard}>
          {!initialLoaded || isLoading ? (
            <AppLoadingState message="Loading confirmed payment history..." />
          ) : errorMessage ? (
            <AppErrorState message={errorMessage} onRetry={refresh} />
          ) : payments.length === 0 ? (
            <AppEmptyState
              icon={Receipt}
              message={
                hasFilters
                  ? 'No confirmed payments match your selected filters.'
                  : 'No confirmed payments recorded yet.'
              }
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className={APP_UI.table}>
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>Receipt Number</th>
                      <th className={APP_UI.tableHeadCell}>Loan Number</th>
                      <th className={APP_UI.tableHeadCell}>Payment Date</th>
                      <th className={APP_UI.tableHeadCellRight}>Payment Amount</th>
                      <th className={APP_UI.tableHeadCell}>Payment Method</th>
                      <th className={APP_UI.tableHeadCell}>Status</th>
                      <th className={APP_UI.tableHeadCellRight}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {payments.map((pmt) => (
                      <tr key={pmt.id} className={APP_UI.tableBodyRow}>
                        <td className="px-4 py-3 font-mono font-semibold text-[#111111]">
                          {pmt.receiptNumber}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[#111111]">
                          {pmt.loanCode} · #{pmt.installmentNumber}
                        </td>
                        <td className={APP_UI.tableCell}>
                          {formatLoanDate(pmt.paymentDate)}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {INR_FORMATTER.format(pmt.paymentAmount)}
                        </td>
                        <td className={APP_UI.tableCell}>{pmt.paymentMethod}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-medium text-white">
                            {pmt.paymentStatus || 'Confirmed'}
                          </span>
                        </td>
                        <td className={APP_UI.tableCellActions}>
                          <div className={APP_UI.tableActionsWrap}>
                            <button
                              type="button"
                              onClick={() => handleOpenReceipt(pmt.id)}
                              className={APP_UI.rowBtn}
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              Receipt
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadReceiptPdf(pmt)}
                              disabled={downloadingId === pmt.id}
                              className={APP_UI.rowBtnPrimary}
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              {downloadingId === pmt.id ? 'PDF...' : 'Download PDF'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className={APP_UI.mobileCardList}>
                {payments.map((pmt) => (
                  <div key={pmt.id} className={APP_UI.mobileCardItem}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-sm font-semibold text-[#111111]">
                          {pmt.receiptNumber}
                        </p>
                        <p className="text-xs text-[#6B7280]">
                          {pmt.loanCode} · EMI #{pmt.installmentNumber} &middot;{' '}
                          {formatLoanDate(pmt.paymentDate)}
                        </p>
                      </div>
                      <span className="inline-flex items-center rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-medium text-white">
                        {pmt.paymentStatus || 'Confirmed'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#6B7280]">{pmt.paymentMethod}</span>
                      <span className="text-sm font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(pmt.paymentAmount)}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenReceipt(pmt.id)}
                        className={APP_UI.rowBtn}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        View Receipt
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadReceiptPdf(pmt)}
                        disabled={downloadingId === pmt.id}
                        className={APP_UI.rowBtnPrimary}
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        {downloadingId === pmt.id ? 'Downloading...' : 'Download Receipt PDF'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {pagination.totalPages > 1 ? (
                <div className={APP_UI.paginationBar}>
                  <span>
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} records)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={pagination.page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className={APP_UI.rowBtn}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={pagination.page >= pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className={APP_UI.rowBtn}
                    >
                      Next
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </section>

        {/* Receipts & Loan Statements Section */}
        <section id="statements" className={APP_UI.detailSectionCard}>
          <div className={APP_UI.detailSectionHeader}>
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[#111111]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#111111]">
                Loan Account Statements (PDF)
              </h3>
            </div>
          </div>

          {bundleLoading && loans.length === 0 ? (
            <AppLoadingState message="Loading loan statements..." />
          ) : loans.length === 0 ? (
            <AppEmptyState message="No loan accounts available for statements." />
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {loans.map((loan) => (
                <div
                  key={loan.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3"
                >
                  <div>
                    <p className="font-mono text-xs font-semibold text-[#111111]">
                      {loan.loanCode}
                    </p>
                    <p className="text-[11px] text-[#6B7280]">
                      {loan.loanTypeName} &middot; {loan.status}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadLoanStatement(loan)}
                    disabled={downloadingStatementId === loan.id}
                    className={APP_UI.rowBtn}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    {downloadingStatementId === loan.id ? 'PDF...' : 'Statement'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {receiptModal.open ? (
          <PaymentReceiptModal
            open={receiptModal.open}
            receipt={receiptModal.data}
            onClose={() => setReceiptModal({ open: false, data: null })}
          />
        ) : null}
      </div>
    </AdminLayout>
  )
}
