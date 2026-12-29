import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  CalendarCheck,
  ClipboardList,
  FileText,
  Receipt,
  RefreshCw,
  Users,
} from 'lucide-react'
import PaymentReceiptModal from '../components/collections/PaymentReceiptModal'
import AdminLayout from '../components/dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import { getPaymentReceipt } from '../services/collectionService'
import { fetchCollectorPortalBundle } from '../services/collectorPortalService'
import {
  getFieldPerformanceOverview,
  getSettlementPreview,
} from '../services/fieldOperationsService'
import {
  computeCollectorDashboardData,
  getCollectorTodayYmd,
} from '../utils/collectorPortalData'
import {
  formatLoanDate,
  getScheduleStatusBadgeClass,
  INR_FORMATTER,
} from '../utils/loanFormat'

function CollectorKpiCard({ label, value, helper }) {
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

export default function CollectorDashboardPage() {
  const { user } = useAuth()
  const [bundle, setBundle] = useState(null)
  const [fieldPerf, setFieldPerf] = useState(null)
  const [settlementPreview, setSettlementPreview] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [receiptError, setReceiptError] = useState('')
  const [activeReceipt, setActiveReceipt] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const refresh = useCallback(() => {
    setErrorMessage('')
    setRefreshTick((t) => t + 1)
  }, [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (active) setIsLoading(true)
        return Promise.all([
          fetchCollectorPortalBundle(controller.signal),
          getFieldPerformanceOverview({}, controller.signal).catch(() => null),
          getSettlementPreview({}, controller.signal).catch(() => null),
        ])
      })
      .then(([data, perfRes, settRes]) => {
        if (!active) return
        setBundle(data)
        setFieldPerf(perfRes?.metrics || null)
        setSettlementPreview(settRes || null)
        setErrorMessage('')
      })
      .catch((error) => {
        if (
          active &&
          error?.name !== 'CanceledError' &&
          error?.name !== 'AbortError'
        ) {
          setErrorMessage(
            extractApiError(error, 'Unable to load collector dashboard data.'),
          )
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [refreshTick])

  const todayYmd = getCollectorTodayYmd()
  const dashboard = useMemo(() => {
    if (!bundle) {
      return {
        assignedCustomersCount: 0,
        assignedActiveLoansCount: 0,
        todaysCollection: 0,
        pendingCollection: 0,
        overdueAmount: 0,
        dueTodayAmount: 0,
        dueTodayPendingCount: 0,
        overdueCount: 0,
        dueAndOverdueQueue: [],
        recentReceipts: [],
      }
    }
    return computeCollectorDashboardData({
      customersSummary: bundle.customersSummary,
      activeLoansTotal: bundle.activeLoansTotal,
      collectionsOverview: bundle.collectionsOverview,
      overdueData: bundle.overdueData,
      recentPayments: bundle.recentPayments,
      todayYmd,
    })
  }, [bundle, todayYmd])

  const handleOpenReceipt = async (paymentItem) => {
    if (!paymentItem?.id) return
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
    }
  }

  return (
    <AdminLayout title="Dashboard">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>
            {user?.fullName ? `Welcome, ${user.fullName}` : 'Collector Dashboard'}
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <Link to="/dashboard/my-customers" className={APP_UI.btnSecondary}>
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              My Customers
            </Link>
            <Link to="/dashboard/field-operations" className={APP_UI.btnSecondary}>
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              Field Operations
            </Link>
            <Link to="/dashboard/collections" className={APP_UI.btnPrimary}>
              <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Collections
            </Link>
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

        {receiptError ? (
          <StatusBanner
            tone="error"
            title="Receipt error"
            message={receiptError}
          />
        ) : null}

        {isLoading && !bundle ? (
          <section className={APP_UI.sectionCard}>
            <AppLoadingState message="Loading collector dashboard..." />
          </section>
        ) : errorMessage && !bundle ? (
          <section className={APP_UI.sectionCard}>
            <AppErrorState message={errorMessage} onRetry={refresh} />
          </section>
        ) : (
          <>
            {/* 6 Summary KPIs */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <CollectorKpiCard
                label="Assigned Customers"
                value={String(dashboard.assignedCustomersCount)}
              />
              <CollectorKpiCard
                label="Assigned Active Loans"
                value={String(dashboard.assignedActiveLoansCount)}
              />
              <CollectorKpiCard
                label="Today's Collection"
                value={INR_FORMATTER.format(dashboard.todaysCollection)}
              />
              <CollectorKpiCard
                label="Pending Collection"
                value={INR_FORMATTER.format(dashboard.pendingCollection)}
                helper={
                  dashboard.dueTodayPendingCount > 0
                    ? `${dashboard.dueTodayPendingCount} installment(s) pending today`
                    : 'All due-today installments settled'
                }
              />
              <CollectorKpiCard
                label="Overdue Amount"
                value={INR_FORMATTER.format(dashboard.overdueAmount)}
                helper={
                  dashboard.overdueCount > 0
                    ? `${dashboard.overdueCount} overdue installment(s)`
                    : 'No overdue installments'
                }
              />
              <CollectorKpiCard
                label="Due Today"
                value={INR_FORMATTER.format(dashboard.dueTodayAmount)}
              />
            </div>

            {fieldPerf ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div>
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Today&apos;s Field Operations & Settlement
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to="/dashboard/field-operations?tab=visits"
                      className={APP_UI.rowBtn}
                    >
                      Field Visits
                    </Link>
                    <Link
                      to="/dashboard/field-operations?tab=promises"
                      className={APP_UI.rowBtn}
                    >
                      Promise-to-Pay
                    </Link>
                    <Link
                      to="/dashboard/field-operations?tab=performance"
                      className={APP_UI.rowBtn}
                    >
                      Targets & Performance
                    </Link>
                    <Link
                      to="/dashboard/field-operations?tab=settlement"
                      className={APP_UI.rowBtnPrimary}
                    >
                      Daily Settlement
                    </Link>
                  </div>
                </div>
                <dl className="grid grid-cols-2 divide-y divide-[#E5E7EB] sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
                  <div className="p-4">
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      Daily Target
                    </dt>
                    <dd className="mt-1.5 text-base font-semibold tabular-nums text-[#111111]">
                      {INR_FORMATTER.format(fieldPerf.todaysTargetAmount || 0)}
                    </dd>
                  </div>
                  <div className="p-4">
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      Remaining Target
                    </dt>
                    <dd className="mt-1.5 text-base font-semibold tabular-nums text-[#111111]">
                      {INR_FORMATTER.format(fieldPerf.remainingTarget || 0)}
                    </dd>
                  </div>
                  <div className="p-4">
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      Achievement %
                    </dt>
                    <dd className="mt-1.5 text-base font-semibold tabular-nums text-[#111111]">
                      {fieldPerf.achievementPercentage !== null
                        ? `${fieldPerf.achievementPercentage}%`
                        : '—'}
                    </dd>
                  </div>
                  <div className="p-4">
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      Success / Missed
                    </dt>
                    <dd className="mt-1.5 text-base font-semibold tabular-nums text-[#111111]">
                      {fieldPerf.successfulCollectionsCount || 0} /{' '}
                      {fieldPerf.missedCollectionsCount || 0}
                    </dd>
                  </div>
                  <div className="p-4">
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      Pending Follow-ups
                    </dt>
                    <dd className="mt-1.5 text-base font-semibold tabular-nums text-[#111111]">
                      {fieldPerf.pendingFollowUpsCount || 0}
                      <span className="ml-1 text-[11px] font-normal text-[#6B7280]">
                        ({fieldPerf.pendingVisitFollowUpsCount || 0}V /{' '}
                        {fieldPerf.pendingPromisesCount || 0}P)
                      </span>
                    </dd>
                  </div>
                  <div className="p-4">
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      Settlement Status
                    </dt>
                    <dd className="mt-1.5 text-sm font-semibold text-[#111111]">
                      {settlementPreview?.settlement?.status || 'Not Submitted'}
                    </dd>
                  </div>
                </dl>
              </section>
            ) : null}

            {/* Due Today / Overdue Customer List */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <div className="flex items-center gap-2">
                  <CalendarCheck
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Due Today &amp; Overdue Customers
                  </h3>
                </div>
                <Link
                  to="/dashboard/collections"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] hover:underline"
                >
                  Open Collections
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {dashboard.dueAndOverdueQueue.length === 0 ? (
                <AppEmptyState
                  icon={CalendarCheck}
                  message="No due-today or overdue installments in your queue."
                />
              ) : (
                <>
                  <div className={APP_UI.mobileCardList}>
                    {dashboard.dueAndOverdueQueue.slice(0, 10).map((item) => (
                      <div key={item.scheduleId} className={APP_UI.mobileCardItem}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="break-words text-sm font-semibold text-[#111111]">
                              {item.customerName}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
                              {item.customerMobile || '—'} ·{' '}
                              <Link
                                to={`/dashboard/loans/${item.loanId}`}
                                className="font-medium text-[#111111] underline"
                              >
                                {item.loanCode}
                              </Link>{' '}
                              · #{item.installmentNumber}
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
                        <dl className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">Due Date</dt>
                            <dd className="mt-0.5 text-[#111111]">
                              {formatLoanDate(item.dueDate)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">Balance</dt>
                            <dd className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-[#111111]">
                              {INR_FORMATTER.format(item.balanceAmount)}
                            </dd>
                          </div>
                        </dl>
                        <div className="flex justify-end border-t border-[#F3F4F6] pt-2.5">
                          <Link
                            to="/dashboard/collections"
                            className={APP_UI.rowBtn}
                          >
                            Collect
                          </Link>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full min-w-[820px] border-collapse text-left">
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>Customer Name</th>
                        <th className={APP_UI.tableHeadCell}>Mobile</th>
                        <th className={APP_UI.tableHeadCell}>Loan ID</th>
                        <th className={APP_UI.tableHeadCellCenter}>
                          Installment
                        </th>
                        <th className={APP_UI.tableHeadCell}>Due Date</th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Balance Amount
                        </th>
                        <th className={APP_UI.tableHeadCell}>Status</th>
                        <th className={APP_UI.tableHeadCellRight}>Action</th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {dashboard.dueAndOverdueQueue.slice(0, 10).map((item) => (
                        <tr key={item.scheduleId} className={APP_UI.tableBodyRow}>
                          <td className={APP_UI.tableCellStrong}>
                            {item.customerName}
                          </td>
                          <td className="px-4 py-3 font-mono text-[#4B5563]">
                            {item.customerMobile || '—'}
                          </td>
                          <td className="px-4 py-3 font-mono font-medium text-[#111111]">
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
                            {INR_FORMATTER.format(item.balanceAmount)}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getScheduleStatusBadgeClass(
                                item.status,
                              )}`}
                            >
                              {item.status}
                            </span>
                          </td>
                          <td className={APP_UI.tableCellActions}>
                            <Link
                              to="/dashboard/collections"
                              className={APP_UI.rowBtn}
                            >
                              Collect
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </section>

            {/* Recent Collection Receipts */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <div className="flex items-center gap-2">
                  <Receipt
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Recent Collection Receipts
                  </h3>
                </div>
                <Link
                  to="/dashboard/collections"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] hover:underline"
                >
                  All Receipts
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {dashboard.recentReceipts.length === 0 ? (
                <AppEmptyState
                  icon={Receipt}
                  message="No collection receipts recorded yet."
                />
              ) : (
                <>
                  <div className={APP_UI.mobileCardList}>
                    {dashboard.recentReceipts.map((pmt) => (
                      <div key={pmt.id} className={APP_UI.mobileCardItem}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="break-words text-sm font-semibold text-[#111111]">
                              {pmt.customerName || '—'}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
                              {pmt.receiptNumber} · {pmt.loanCode}
                            </p>
                          </div>
                          <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-[#111111]">
                            {INR_FORMATTER.format(pmt.totalPaid)}
                          </span>
                        </div>
                        <dl className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">Date</dt>
                            <dd className="mt-0.5 text-[#111111]">
                              {formatLoanDate(pmt.paymentDate)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">Method</dt>
                            <dd className="mt-0.5 text-[#111111]">
                              {pmt.paymentMethodName || '—'}
                            </dd>
                          </div>
                        </dl>
                        <div className="flex justify-end border-t border-[#F3F4F6] pt-2.5">
                          <button
                            type="button"
                            onClick={() => handleOpenReceipt(pmt)}
                            className={APP_UI.rowBtn}
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            View Receipt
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
                        <th className={APP_UI.tableHeadCell}>Customer Name</th>
                        <th className={APP_UI.tableHeadCell}>Loan ID</th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Paid Amount
                        </th>
                        <th className={APP_UI.tableHeadCell}>Method</th>
                        <th className={APP_UI.tableHeadCell}>Receipt No</th>
                        <th className={APP_UI.tableHeadCellRight}>Receipt</th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {dashboard.recentReceipts.map((pmt) => (
                        <tr key={pmt.id} className={APP_UI.tableBodyRow}>
                          <td className={APP_UI.tableCell}>
                            {formatLoanDate(pmt.paymentDate)}
                          </td>
                          <td className={APP_UI.tableCellStrong}>
                            {pmt.customerName || '—'}
                          </td>
                          <td className="px-4 py-3 font-mono text-[#111111]">
                            {pmt.loanCode}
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
                              onClick={() => handleOpenReceipt(pmt)}
                              className={APP_UI.rowBtn}
                            >
                              <FileText
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              View Receipt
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
        onClose={() => setActiveReceipt(null)}
      />
    </AdminLayout>
  )
}
