import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  BookOpen,
  CalendarCheck,
  FileDown,
  HelpCircle,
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
import { useAuth } from '../hooks/useAuth'
import { useCustomerPortalBundle } from '../hooks/useCustomerPortalBundle'
import {
  buildCustomerInstallmentQueue,
  computeCustomerDashboardSummary,
  getKolkataTodayYmd,
} from '../utils/customerPortalData'
import { formatLoanDate, INR_FORMATTER } from '../utils/loanFormat'

const QUICK_ACCESS_LINKS = [
  {
    title: 'My Loans',
    caption: 'View loan accounts & balances',
    to: '/dashboard/loans',
    icon: Wallet,
  },
  {
    title: 'EMI Schedule',
    caption: 'Track upcoming & paid EMIs',
    to: '/dashboard/emi-schedule',
    icon: CalendarCheck,
  },
  {
    title: 'Payment History',
    caption: 'Review confirmed payments',
    to: '/dashboard/payments',
    icon: BookOpen,
  },
  {
    title: 'Receipts & Statements',
    caption: 'Download PDF receipts & statements',
    to: '/dashboard/payments#statements',
    icon: FileDown,
  },
  {
    title: 'Notifications',
    caption: 'Due reminders & updates',
    to: '/dashboard/notifications',
    icon: Bell,
  },
  {
    title: 'Support',
    caption: 'Get help or submit a ticket',
    to: '/dashboard/help',
    icon: HelpCircle,
  },
]

export default function CustomerDashboardPage() {
  const { user } = useAuth()
  const { bundle, isLoading, errorMessage, refresh } = useCustomerPortalBundle(
    'Unable to load your customer dashboard.',
  )
  const todayYmd = getKolkataTodayYmd()

  const installments = useMemo(() => {
    if (!bundle) return []
    return buildCustomerInstallmentQueue(
      bundle.loanDetailsList,
      todayYmd,
      bundle.collectionsOverview?.items || [],
    )
  }, [bundle, todayYmd])

  const summary = useMemo(() => {
    if (!bundle) {
      return {
        activeLoansCount: 0,
        totalLoanAmount: 0,
        totalAmountPaid: 0,
        outstandingBalance: 0,
        nextInstallmentAmount: null,
        nextDueDate: null,
        nextInstallmentLoanCode: '',
        nextInstallmentNumber: null,
        overdueAmount: 0,
        overdueInstallmentsCount: 0,
      }
    }
    return computeCustomerDashboardSummary({
      profileData: bundle.profileData,
      loans: bundle.loans,
      installments,
      payments: bundle.payments,
      overdueData: bundle.overdueData,
      todayYmd,
    })
  }, [bundle, installments, todayYmd])

  const upcomingRows = useMemo(
    () =>
      installments
        .filter((item) => item.isEligibleForPayment)
        .sort((a, b) => {
          if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate)
          return a.installmentNumber - b.installmentNumber
        })
        .slice(0, 6),
    [installments],
  )

  const recentPayments = useMemo(
    () => (bundle?.payments || []).slice(0, 5),
    [bundle?.payments],
  )

  const customer = bundle?.profileData?.customer
  const displayName = customer?.fullName || user?.fullName || 'Customer'

  return (
    <AdminLayout title="Dashboard">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <div>
            <h2 className={APP_UI.pageTitle}>Welcome back, {displayName}</h2>
            <p className="mt-0.5 text-xs text-[#6B7280]">
              {customer?.customerCode ? `Customer ID: ${customer.customerCode}` : 'Customer Self-Service Portal'}
            </p>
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
            {/* Customer Financial KPI Cards */}
            <section className={APP_UI.kpiGrid3}>
              <article className={APP_UI.metricCard}>
                <p className="text-xs font-medium text-[#6B7280]">Total Active Loans</p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-[#111111]">
                  {summary.activeLoansCount}
                </p>
              </article>

              <article className={APP_UI.metricCard}>
                <p className="text-xs font-medium text-[#6B7280]">Total Outstanding Amount</p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-[#111111]">
                  {INR_FORMATTER.format(summary.outstandingBalance)}
                </p>
              </article>

              <article className={APP_UI.metricCard}>
                <p className="text-xs font-medium text-[#6B7280]">Total Amount Repaid</p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-[#111111]">
                  {INR_FORMATTER.format(summary.totalAmountPaid)}
                </p>
              </article>

              <article className={APP_UI.metricCard}>
                <p className="text-xs font-medium text-[#6B7280]">Next EMI Due Date</p>
                <p className="mt-2 text-xl font-semibold tabular-nums text-[#111111]">
                  {summary.nextDueDate ? formatLoanDate(summary.nextDueDate) : 'No Pending EMI'}
                </p>
                {summary.nextInstallmentLoanCode ? (
                  <p className="mt-1 text-[11px] text-[#6B7280]">
                    {summary.nextInstallmentLoanCode} · EMI #{summary.nextInstallmentNumber}
                  </p>
                ) : null}
              </article>

              <article className={APP_UI.metricCard}>
                <p className="text-xs font-medium text-[#6B7280]">Next EMI Amount</p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-[#111111]">
                  {summary.nextInstallmentAmount !== null
                    ? INR_FORMATTER.format(summary.nextInstallmentAmount)
                    : INR_FORMATTER.format(0)}
                </p>
              </article>

              {summary.overdueAmount > 0 ? (
                <article className="flex h-full min-h-[104px] min-w-0 flex-col justify-between rounded-xl border border-[#111111] bg-[#111111] p-4 text-white sm:min-h-[112px] sm:p-5">
                  <p className="text-xs font-medium text-white/80">Total Overdue Amount</p>
                  <p className="mt-2 text-2xl font-semibold tabular-nums text-white">
                    {INR_FORMATTER.format(summary.overdueAmount)}
                  </p>
                  <p className="mt-1 text-[11px] text-white/75">
                    {summary.overdueInstallmentsCount} overdue installment(s)
                  </p>
                </article>
              ) : null}
            </section>

            {/* Quick Access */}
            <section className={APP_UI.detailSectionCard}>
              <h3 className="text-sm font-semibold text-[#111111]">Quick Access</h3>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {QUICK_ACCESS_LINKS.map((item) => {
                  const Icon = item.icon
                  return (
                    <Link
                      key={item.title}
                      to={item.to}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3 transition hover:border-[#111111] hover:bg-white"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111111]">
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div>
                          <p className="text-xs font-semibold text-[#111111]">{item.title}</p>
                          <p className="text-[11px] text-[#6B7280]">{item.caption}</p>
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 text-[#6B7280]" aria-hidden="true" />
                    </Link>
                  )
                })}
              </div>
            </section>

            {/* Upcoming Payments & Recent Activity */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">Upcoming Payments</h3>
                  <Link
                    to="/dashboard/emi-schedule"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] hover:underline"
                  >
                    Full EMI Schedule
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {upcomingRows.length === 0 ? (
                  <AppEmptyState message="You have no pending EMI installments." />
                ) : (
                  <div className="divide-y divide-[#E5E7EB]">
                    {upcomingRows.map((row) => (
                      <div
                        key={row.key}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div>
                          <p className="font-mono font-semibold text-[#111111]">
                            {row.loanCode} · #{row.installmentNumber}
                          </p>
                          <p className="mt-0.5 text-[#6B7280]">
                            Due {formatLoanDate(row.dueDate)} · Status: {row.status}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-semibold tabular-nums text-[#111111]">
                            {INR_FORMATTER.format(row.remainingAmount)}
                          </p>
                          {row.paidAmount > 0 ? (
                            <p className="text-[11px] text-[#6B7280]">
                              Paid {INR_FORMATTER.format(row.paidAmount)}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">Recent Payments</h3>
                  <Link
                    to="/dashboard/payments"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] hover:underline"
                  >
                    Payment History
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {recentPayments.length === 0 ? (
                  <AppEmptyState message="No confirmed payments recorded yet." />
                ) : (
                  <div className="divide-y divide-[#E5E7EB]">
                    {recentPayments.map((pmt) => (
                      <div
                        key={pmt.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div>
                          <p className="font-mono font-semibold text-[#111111]">
                            {pmt.receiptNumber}
                          </p>
                          <p className="mt-0.5 text-[#6B7280]">
                            {pmt.loanCode} &middot; {formatLoanDate(pmt.paymentDate)} &middot;{' '}
                            {pmt.paymentMethod}
                          </p>
                        </div>
                        <p className="font-semibold tabular-nums text-[#111111]">
                          {INR_FORMATTER.format(pmt.paymentAmount)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </AdminLayout>
  )
}
