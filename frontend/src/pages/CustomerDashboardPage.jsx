import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  CalendarCheck,
  Receipt,
  RefreshCw,
  Wallet,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import { useCustomerPortalBundle } from '../hooks/useCustomerPortalBundle'
import {
  getNotifications,
  subscribeNotificationChanges,
} from '../services/notificationService'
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

function KpiCard({ label, value, helper }) {
  return (
    <div className={APP_UI.metricCard}>
      <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
        {label}
      </p>
      <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
        {value}
      </p>
      {helper ? (
        <p className="mt-1.5 text-[11px] text-[#6B7280]">{helper}</p>
      ) : null}
    </div>
  )
}

export default function CustomerDashboardPage() {
  const { bundle, isLoading, errorMessage, refresh } = useCustomerPortalBundle(
    'Unable to load your dashboard right now.',
  )
  const [notificationsPreview, setNotificationsPreview] = useState([])
  const [notifTick, setNotifTick] = useState(0)

  useEffect(() => {
    const unsubscribe = subscribeNotificationChanges(() => {
      setNotifTick((t) => t + 1)
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    getNotifications(
      { filter: 'pending', page: 1, limit: 5 },
      controller.signal,
      { forceRefresh: notifTick > 0 },
    )
      .then((res) => {
        if (active) {
          setNotificationsPreview(Array.isArray(res?.items) ? res.items : [])
        }
      })
      .catch(() => {
        // Non-blocking preview fetch
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [notifTick, bundle])
  const todayYmd = getLocalTodayYmd()

  const derived = useMemo(() => {
    if (!bundle) {
      return {
        summary: {
          totalLoanAmount: 0,
          totalAmountPaid: 0,
          outstandingBalance: 0,
          nextInstallmentAmount: null,
          nextDueDate: null,
          nextInstallmentLoanCode: '',
          nextInstallmentNumber: null,
          overdueAmount: 0,
          overdueInstallmentsCount: 0,
        },
        upcomingInstallments: [],
        recentPayments: [],
        notificationsPreview: [],
      }
    }

    const installments = buildCustomerInstallmentQueue(
      bundle.loanDetailsList,
      todayYmd,
      bundle.collectionsData?.items || [],
    )
    const summary = computeCustomerDashboardSummary({
      profileData: bundle.profileData,
      loans: bundle.loans,
      installments,
      payments: bundle.payments,
      overdueData: bundle.overdueData,
      todayYmd,
    })

    const upcomingInstallments = installments
      .filter((item) => item.loanStatus === 'Active')
      .slice(0, 8)

    const recentPayments = (bundle.payments || []).slice(0, 5)

    return {
      summary,
      upcomingInstallments,
      recentPayments,
    }
  }, [bundle, todayYmd])

  const customerName = bundle?.profileData?.customer?.fullName || ''
  const customerCode = bundle?.profileData?.customer?.customerCode || ''

  return (
    <AdminLayout title="Dashboard">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <div>
            <h2 className={APP_UI.pageTitle}>
              {customerName ? `Welcome, ${customerName}` : 'Customer Dashboard'}
            </h2>
            {customerCode ? (
              <p className="mt-0.5 font-mono text-xs text-[#6B7280]">
                Account ID: {customerCode}
              </p>
            ) : null}
          </div>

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

        {isLoading && !bundle ? (
          <section className={APP_UI.sectionCard}>
            <AppLoadingState message="Loading your loan overview..." />
          </section>
        ) : errorMessage && !bundle ? (
          <section className={APP_UI.sectionCard}>
            <AppErrorState message={errorMessage} onRetry={refresh} />
          </section>
        ) : (
          <>
            {/* 6 Summary Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <KpiCard
                label="Total Loan Amount"
                value={INR_FORMATTER.format(derived.summary.totalLoanAmount)}
              />
              <KpiCard
                label="Total Amount Paid"
                value={INR_FORMATTER.format(derived.summary.totalAmountPaid)}
              />
              <KpiCard
                label="Outstanding Balance"
                value={INR_FORMATTER.format(derived.summary.outstandingBalance)}
              />
              <KpiCard
                label="Next Installment Amount"
                value={
                  derived.summary.nextInstallmentAmount !== null
                    ? INR_FORMATTER.format(
                        derived.summary.nextInstallmentAmount,
                      )
                    : '—'
                }
                helper={
                  derived.summary.nextInstallmentLoanCode
                    ? `${derived.summary.nextInstallmentLoanCode} · Installment #${derived.summary.nextInstallmentNumber}`
                    : 'No upcoming installment due'
                }
              />
              <KpiCard
                label="Next Due Date"
                value={
                  derived.summary.nextDueDate
                    ? formatLoanDate(derived.summary.nextDueDate)
                    : '—'
                }
              />
              <KpiCard
                label="Overdue Amount"
                value={INR_FORMATTER.format(derived.summary.overdueAmount)}
                helper={
                  derived.summary.overdueInstallmentsCount > 0
                    ? `${derived.summary.overdueInstallmentsCount} overdue installment(s)`
                    : 'No overdue installments'
                }
              />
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
                <Link
                  to="/dashboard/payments"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] hover:underline"
                >
                  Open Payments
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              <div className={APP_UI.mobileCardList}>
                {derived.upcomingInstallments.length === 0 ? (
                  <AppEmptyState
                    icon={Wallet}
                    message="No installments due for active loans."
                  />
                ) : (
                  derived.upcomingInstallments.map((item) => (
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
                          <dt className="text-[11px] text-[#6B7280]">Amount</dt>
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
                    </div>
                  ))
                )}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[780px] border-collapse text-left">
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>Loan ID</th>
                      <th className={APP_UI.tableHeadCellCenter}>Installment</th>
                      <th className={APP_UI.tableHeadCell}>Due Date</th>
                      <th className={APP_UI.tableHeadCellRight}>Amount</th>
                      <th className={APP_UI.tableHeadCellRight}>Paid</th>
                      <th className={APP_UI.tableHeadCellRight}>Remaining</th>
                      <th className={APP_UI.tableHeadCell}>Status</th>
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {derived.upcomingInstallments.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-0">
                          <AppEmptyState
                            icon={Wallet}
                            message="No installments due for active loans."
                          />
                        </td>
                      </tr>
                    ) : (
                      derived.upcomingInstallments.map((item) => (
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
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Bottom 2-column grid: Recent Payments + Notifications Preview */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div className="flex items-center gap-2">
                    <Receipt
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Recent Payments
                    </h3>
                  </div>
                  <Link
                    to="/dashboard/payments"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] hover:underline"
                  >
                    All Payments
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {derived.recentPayments.length === 0 ? (
                  <AppEmptyState
                    icon={Receipt}
                    message="No payment receipts recorded yet."
                  />
                ) : (
                  <ul className="divide-y divide-[#E5E7EB]">
                    {derived.recentPayments.map((pmt) => (
                      <li
                        key={pmt.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 hover:bg-[#FAFAFA]"
                      >
                        <div>
                          <p className="font-mono text-xs font-semibold text-[#111111]">
                            {pmt.receiptNumber} · {pmt.loanCode}
                          </p>
                          <p className="mt-0.5 text-xs text-[#6B7280]">
                            Installment #{pmt.installmentNumber} ·{' '}
                            {formatLoanDate(pmt.paymentDate)} ·{' '}
                            {pmt.paymentMethodName || 'Recorded'}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-semibold tabular-nums text-[#111111]">
                            {INR_FORMATTER.format(pmt.totalPaid)}
                          </p>
                          <Link
                            to={`/dashboard/payments?receipt=${pmt.id}`}
                            className="text-[11px] font-medium text-[#111111] underline"
                          >
                            View Receipt
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div className="flex items-center gap-2">
                    <Bell
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Notifications Preview
                    </h3>
                  </div>
                  <Link
                    to="/dashboard/notifications"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] hover:underline"
                  >
                    View All
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {notificationsPreview.length === 0 ? (
                  <AppEmptyState
                    icon={Bell}
                    message="No due today or overdue notifications."
                  />
                ) : (
                  <ul className="divide-y divide-[#E5E7EB]">
                    {notificationsPreview.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-col gap-1 px-4 py-3.5 hover:bg-[#FAFAFA]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center rounded-full border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[#111111]">
                            {item.notificationType === 'OVERDUE'
                              ? 'Overdue'
                              : 'Due Today'}
                          </span>
                          <span className="text-[11px] text-[#6B7280]">
                            Due: {formatLoanDate(item.dueDate)}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-[#111111]">
                          {item.loanCode} · Installment #{item.installmentNumber}
                        </p>
                        <p className="text-xs text-[#4B5563]">
                          Remaining: {INR_FORMATTER.format(item.outstandingAmount)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </AdminLayout>
  )
}
