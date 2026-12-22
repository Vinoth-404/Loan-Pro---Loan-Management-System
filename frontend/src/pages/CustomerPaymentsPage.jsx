import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  CalendarCheck,
  CreditCard,
  FileText,
  Receipt,
  RefreshCw,
} from 'lucide-react'
import PaymentReceiptModal from '../components/collections/PaymentReceiptModal'
import AdminLayout from '../components/dashboard/AdminLayout'
import { AppErrorState, AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useCustomerPortalBundle } from '../hooks/useCustomerPortalBundle'
import { extractApiError } from '../services/api'
import { getPaymentReceipt } from '../services/collectionService'
import {
  buildCustomerInstallmentQueue,
  computeCustomerDashboardSummary,
  getLocalTodayYmd,
} from '../utils/customerPortalData'
import {
  formatLoanDate,
  getScheduleStatusBadgeClass,
  INR_FORMATTER,
} from '../utils/loanFormat'

export default function CustomerPaymentsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const receiptIdParam = searchParams.get('receipt')
  const { bundle, isLoading, errorMessage, refresh } = useCustomerPortalBundle(
    'Unable to load your payment details.',
  )
  const [activeReceipt, setActiveReceipt] = useState(null)
  const [receiptError, setReceiptError] = useState('')
  const [loadingReceiptId, setLoadingReceiptId] = useState(null)
  const todayYmd = getLocalTodayYmd()

  useEffect(() => {
    const parsedId = Number(receiptIdParam)
    if (!Number.isInteger(parsedId) || parsedId <= 0) return undefined

    let active = true
    const controller = new AbortController()
    getPaymentReceipt(parsedId, controller.signal)
      .then((res) => {
        if (active && res?.receipt) {
          setActiveReceipt(res.receipt)
          setReceiptError('')
        }
      })
      .catch((error) => {
        if (active && error?.name !== 'CanceledError') {
          setReceiptError(extractApiError(error, 'Unable to load receipt.'))
        }
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [receiptIdParam])

  const { summary, upcomingInstallments, payments } = useMemo(() => {
    if (!bundle) {
      return {
        summary: {
          totalAmountPaid: 0,
          outstandingBalance: 0,
          nextInstallmentAmount: null,
          nextDueDate: null,
          nextInstallmentLoanCode: '',
          nextInstallmentNumber: null,
          overdueAmount: 0,
        },
        upcomingInstallments: [],
        payments: [],
      }
    }

    const queue = buildCustomerInstallmentQueue(
      bundle.loanDetailsList,
      todayYmd,
      bundle.collectionsData?.items || [],
    )
    const dashSummary = computeCustomerDashboardSummary({
      profileData: bundle.profileData,
      loans: bundle.loans,
      installments: queue,
      payments: bundle.payments,
      overdueData: bundle.overdueData,
      todayYmd,
    })

    const unpaid = queue.filter((item) => item.isEligibleForPayment)

    return {
      summary: dashSummary,
      upcomingInstallments: unpaid,
      payments: bundle.payments || [],
    }
  }, [bundle, todayYmd])

  const handleOpenReceipt = async (paymentItem) => {
    if (!paymentItem?.id || loadingReceiptId) return
    setLoadingReceiptId(paymentItem.id)
    setReceiptError('')
    try {
      const res = await getPaymentReceipt(paymentItem.id)
      if (res?.receipt) {
        setActiveReceipt(res.receipt)
      }
    } catch (error) {
      setReceiptError(
        extractApiError(error, 'Unable to load payment receipt.'),
      )
    } finally {
      setLoadingReceiptId(null)
    }
  }

  const handleCloseReceipt = () => {
    setActiveReceipt(null)
    if (receiptIdParam) {
      setSearchParams({}, { replace: true })
    }
  }

  const hasOverdue = Number(summary.overdueAmount || 0) > 0

  return (
    <AdminLayout title="Payments">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Payments</h2>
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

        {receiptError ? (
          <StatusBanner
            tone="error"
            title="Receipt error"
            message={receiptError}
          />
        ) : null}

        {isLoading && !bundle ? (
          <section className={APP_UI.sectionCard}>
            <AppLoadingState message="Loading upcoming installments and payment history..." />
          </section>
        ) : errorMessage && !bundle ? (
          <section className={APP_UI.sectionCard}>
            <AppErrorState message={errorMessage} onRetry={refresh} />
          </section>
        ) : (
          <>
            {/* Summary Cards */}
            <div className={hasOverdue ? APP_UI.kpiGrid4 : APP_UI.kpiGrid3}>
              <div className={APP_UI.metricCard}>
                <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
                  Outstanding Balance
                </p>
                <p className="mt-3 text-2xl font-semibold tabular-nums text-[#111111]">
                  {INR_FORMATTER.format(summary.outstandingBalance)}
                </p>
              </div>

              <div className={APP_UI.metricCard}>
                <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
                  Total Paid
                </p>
                <p className="mt-3 text-2xl font-semibold tabular-nums text-[#111111]">
                  {INR_FORMATTER.format(summary.totalAmountPaid)}
                </p>
              </div>

              <div className={APP_UI.metricCard}>
                <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
                  Next Due Date &amp; Amount
                </p>
                <p className="mt-3 text-xl font-semibold tabular-nums text-[#111111]">
                  {summary.nextDueDate
                    ? `${formatLoanDate(summary.nextDueDate)} · ${INR_FORMATTER.format(
                        summary.nextInstallmentAmount ?? 0,
                      )}`
                    : '—'}
                </p>
                {summary.nextInstallmentLoanCode ? (
                  <p className="mt-1 text-[11px] text-[#6B7280]">
                    {summary.nextInstallmentLoanCode} · Installment #
                    {summary.nextInstallmentNumber}
                  </p>
                ) : null}
              </div>

              {hasOverdue ? (
                <div className={APP_UI.metricCard}>
                  <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
                    Overdue Amount
                  </p>
                  <p className="mt-3 text-2xl font-semibold tabular-nums text-[#111111]">
                    {INR_FORMATTER.format(summary.overdueAmount)}
                  </p>
                </div>
              ) : null}
            </div>

            {/* Upcoming Payments */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <div className="flex items-center gap-2">
                  <CalendarCheck
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Upcoming Payments
                  </h3>
                </div>
                <p className="text-xs text-[#6B7280]">
                  Online Pay Now is unavailable until a payment gateway is
                  configured.
                </p>
              </div>

              {upcomingInstallments.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#6B7280]">
                  No upcoming unpaid installments found.
                </div>
              ) : (
                <>
                  <div className={APP_UI.mobileCardList}>
                    {upcomingInstallments.map((item) => (
                      <div key={item.key} className={APP_UI.mobileCardItem}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <Link
                              to={`/dashboard/loans/${item.loanId}`}
                              className="font-mono text-sm font-semibold text-[#111111] hover:underline"
                            >
                              {item.loanCode}
                            </Link>
                            <p className="mt-0.5 text-xs text-[#6B7280]">
                              Installment #{item.installmentNumber} · Due{' '}
                              {formatLoanDate(item.dueDate)}
                            </p>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getScheduleStatusBadgeClass(
                              item.status,
                            )}`}
                          >
                            {item.status}
                          </span>
                        </div>
                        <dl className="grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">
                              Amount
                            </dt>
                            <dd className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-[#111111]">
                              {INR_FORMATTER.format(item.installmentAmount)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">Paid</dt>
                            <dd className="mt-0.5 whitespace-nowrap tabular-nums text-[#4B5563]">
                              {INR_FORMATTER.format(item.paidAmount)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">
                              Remaining
                            </dt>
                            <dd className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-[#111111]">
                              {INR_FORMATTER.format(item.remainingAmount)}
                            </dd>
                          </div>
                        </dl>
                        <div className="flex justify-end border-t border-[#F3F4F6] pt-2.5">
                          <button
                            type="button"
                            disabled
                            aria-disabled="true"
                            title="Online payments are unavailable because no payment gateway is configured"
                            className={APP_UI.rowBtn}
                          >
                            Pay Now (Unavailable)
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full min-w-[880px] border-collapse text-left">
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>Loan ID</th>
                        <th className={APP_UI.tableHeadCellCenter}>
                          Installment Number
                        </th>
                        <th className={APP_UI.tableHeadCell}>Due Date</th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Installment Amount
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Paid Amount
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Remaining Amount
                        </th>
                        <th className={APP_UI.tableHeadCell}>Status</th>
                        <th className={APP_UI.tableHeadCellRight}>Action</th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {upcomingInstallments.map((item) => (
                        <tr key={item.key} className={APP_UI.tableBodyRow}>
                          <td className="px-4 py-3 font-mono font-semibold text-[#111111]">
                            <Link
                              to={`/dashboard/loans/${item.loanId}`}
                              className="hover:underline"
                            >
                              {item.loanCode}
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-center tabular-nums text-[#111111]">
                            #{item.installmentNumber}
                          </td>
                          <td className={APP_UI.tableCell}>
                            {formatLoanDate(item.dueDate)}
                          </td>
                          <td className={APP_UI.tableCellAmount}>
                            {INR_FORMATTER.format(item.installmentAmount)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-[#4B5563]">
                            {INR_FORMATTER.format(item.paidAmount)}
                          </td>
                          <td className={APP_UI.tableCellAmount}>
                            {INR_FORMATTER.format(item.remainingAmount)}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getScheduleStatusBadgeClass(
                                item.status,
                              )}`}
                            >
                              {item.status}
                            </span>
                            {item.isPartiallyPaid ? (
                              <span className="ml-1.5 text-[11px] text-[#6B7280]">
                                (Partial)
                              </span>
                            ) : null}
                          </td>
                          <td className={APP_UI.tableCellActions}>
                            <button
                              type="button"
                              disabled
                              aria-disabled="true"
                              title="Online payments are unavailable because no payment gateway is configured"
                              className={APP_UI.rowBtn}
                            >
                              <CreditCard
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Pay Now
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </section>

            {/* Payment History */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <div className="flex items-center gap-2">
                  <Receipt
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Payment History
                  </h3>
                </div>
              </div>

              {payments.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#6B7280]">
                  No payment receipts recorded yet.
                </div>
              ) : (
                <>
                  <div className={APP_UI.mobileCardList}>
                    {payments.map((pmt) => (
                      <div key={pmt.id} className={APP_UI.mobileCardItem}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-mono text-sm font-semibold text-[#111111]">
                              {pmt.receiptNumber}
                            </p>
                            <p className="mt-0.5 font-mono text-xs text-[#6B7280]">
                              <Link
                                to={`/dashboard/loans/${pmt.loanId}`}
                                className="hover:underline"
                              >
                                {pmt.loanCode}
                              </Link>{' '}
                              · {formatLoanDate(pmt.paymentDate)}
                            </p>
                          </div>
                          <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-[#111111]">
                            {INR_FORMATTER.format(pmt.totalPaid)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 border-t border-[#F3F4F6] pt-2.5 text-xs">
                          <span className="text-[#6B7280]">
                            Method: {pmt.paymentMethodName || '—'}
                          </span>
                          <button
                            type="button"
                            disabled={loadingReceiptId === pmt.id}
                            onClick={() => handleOpenReceipt(pmt)}
                            className={APP_UI.rowBtn}
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            {loadingReceiptId === pmt.id
                              ? 'Loading...'
                              : 'View / Print Receipt'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full min-w-[760px] border-collapse text-left">
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>Payment Date</th>
                        <th className={APP_UI.tableHeadCell}>Loan ID</th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Paid Amount
                        </th>
                        <th className={APP_UI.tableHeadCell}>Payment Method</th>
                        <th className={APP_UI.tableHeadCell}>Receipt Number</th>
                        <th className={APP_UI.tableHeadCellRight}>
                          View / Download Receipt
                        </th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {payments.map((pmt) => (
                        <tr key={pmt.id} className={APP_UI.tableBodyRow}>
                          <td className={APP_UI.tableCell}>
                            {formatLoanDate(pmt.paymentDate)}
                          </td>
                          <td className="px-4 py-3 font-mono text-[#111111]">
                            <Link
                              to={`/dashboard/loans/${pmt.loanId}`}
                              className="hover:underline"
                            >
                              {pmt.loanCode}
                            </Link>
                          </td>
                          <td className={APP_UI.tableCellAmount}>
                            {INR_FORMATTER.format(pmt.totalPaid)}
                          </td>
                          <td className={APP_UI.tableCell}>
                            {pmt.paymentMethodName || '—'}
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold text-[#111111]">
                            {pmt.receiptNumber}
                          </td>
                          <td className={APP_UI.tableCellActions}>
                            <button
                              type="button"
                              disabled={loadingReceiptId === pmt.id}
                              onClick={() => handleOpenReceipt(pmt)}
                              className={APP_UI.rowBtn}
                            >
                              <FileText
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              {loadingReceiptId === pmt.id
                                ? 'Loading...'
                                : 'View / Print Receipt'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </section>
          </>
        )}
      </div>

      <PaymentReceiptModal
        receipt={activeReceipt}
        onClose={handleCloseReceipt}
      />
    </AdminLayout>
  )
}
