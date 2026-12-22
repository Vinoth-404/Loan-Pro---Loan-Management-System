import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileText,
  RefreshCw,
  Search,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react'
import CollectPaymentModal from '../components/collections/CollectPaymentModal'
import LoanCollectorAssignModal from '../components/collections/LoanCollectorAssignModal'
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
import {
  assignLoanCollector,
  getCollectionsOverview,
  getPaymentHistory,
  getPaymentReceipt,
  recordCollectionPayment,
} from '../services/collectionService'
import {
  formatLoanDate,
  getScheduleStatusBadgeClass,
  INR_FORMATTER,
} from '../utils/loanFormat'
import { getPortalBasePath } from '../utils/portalPaths'

const FREQUENCY_TABS = [
  {
    key: 'DAILY',
    label: 'Daily',
    dueLabel: "Today's Due",
    collectedLabel: 'Collected Today',
  },
  {
    key: 'WEEKLY',
    label: 'Weekly',
    dueLabel: "This Week's Due",
    collectedLabel: 'Collected This Week',
  },
  {
    key: 'MONTHLY',
    label: 'Monthly',
    dueLabel: "This Month's Due",
    collectedLabel: 'Collected This Month',
  },
]

const STATUS_OPTIONS = [
  'Paid',
  'Paid in Advance',
  'Upcoming',
  'Due Today',
  'Partially Paid',
  'Overdue',
  'Partially Paid Overdue',
]
const FRIENDLY_LOAD_ERROR = 'Unable to load collections. Please try again.'

const createInitialTabFilters = () => ({
  searchInput: '',
  dueDate: '',
  status: 'all',
  collector: 'all',
  page: 1,
  historyPage: 1,
  historyDateFrom: '',
  historyDateTo: '',
})

function SummaryCard({ label, value }) {
  return (
    <div className={APP_UI.metricCard}>
      <p className="text-xs font-medium uppercase tracking-wider text-[#6B7280]">
        {label}
      </p>
      <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
        {value === null || value === undefined
          ? '—'
          : INR_FORMATTER.format(Number(value))}
      </p>
    </div>
  )
}

export default function CollectionsPage() {
  const { user } = useAuth()
  const isStaff = user?.role !== 'Customer'
  const isCollectorUser = user?.role === 'Collector'
  const isAdmin = user?.role === 'Admin'
  const basePath = getPortalBasePath(user?.role)

  const [activeFrequency, setActiveFrequency] = useState('DAILY')
  const [filtersByTab, setFiltersByTab] = useState({
    DAILY: createInitialTabFilters(),
    WEEKLY: createInitialTabFilters(),
    MONTHLY: createInitialTabFilters(),
  })
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  const [summary, setSummary] = useState(null)
  const [metadata, setMetadata] = useState({
    paymentMethods: [],
    collectors: [],
  })
  const [rows, setRows] = useState([])
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  })
  const [isLoadingList, setIsLoadingList] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [historyRows, setHistoryRows] = useState([])
  const [historyPagination, setHistoryPagination] = useState({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  })
  const [isLoadingHistory, setIsLoadingHistory] = useState(true)
  const [historyError, setHistoryError] = useState('')

  const [actionError, setActionError] = useState('')
  const [actionBanner, setActionBanner] = useState(null)

  const [collectModal, setCollectModal] = useState({
    open: false,
    item: null,
    seq: 0,
  })
  const [assignModal, setAssignModal] = useState({
    open: false,
    item: null,
    seq: 0,
  })
  const [activeReceipt, setActiveReceipt] = useState(null)

  const activeTabMeta =
    FREQUENCY_TABS.find((t) => t.key === activeFrequency) || FREQUENCY_TABS[0]
  const currentFilters = filtersByTab[activeFrequency]

  const updateCurrentTabFilter = (patch) => {
    setFiltersByTab((prev) => ({
      ...prev,
      [activeFrequency]: {
        ...prev[activeFrequency],
        ...patch,
      },
    }))
  }

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(currentFilters.searchInput.trim())
    }, 200)
    return () => clearTimeout(t)
  }, [currentFilters.searchInput])

  // Load frequency-filtered summary & installment schedule
  useEffect(() => {
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (active) {
          setIsLoadingList(true)
          setLoadError('')
        }
        return getCollectionsOverview(
          {
            frequency: activeFrequency,
            search: debouncedSearch,
            dueDate: currentFilters.dueDate,
            status: currentFilters.status,
            assignedCollectorId: currentFilters.collector,
            page: currentFilters.page,
            limit: 15,
          },
          controller.signal,
        )
      })
      .then((data) => {
        if (!active) return
        if (data.summary) setSummary(data.summary)
        if (data.metadata) setMetadata(data.metadata)
        setRows(data.items || [])
        setPagination(
          data.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 },
        )
        setLoadError('')
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setSummary(null)
          setRows([])
          setPagination({ page: 1, limit: 15, total: 0, totalPages: 1 })
          setLoadError(FRIENDLY_LOAD_ERROR)
        }
      })
      .finally(() => {
        if (active) setIsLoadingList(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [
    activeFrequency,
    debouncedSearch,
    currentFilters.dueDate,
    currentFilters.status,
    currentFilters.collector,
    currentFilters.page,
    refreshTick,
  ])

  // Load frequency-scoped Payment History
  useEffect(() => {
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (active) {
          setIsLoadingHistory(true)
          setHistoryError('')
        }
        return getPaymentHistory(
          {
            frequency: activeFrequency,
            search: debouncedSearch,
            dateFrom: currentFilters.historyDateFrom,
            dateTo: currentFilters.historyDateTo,
            page: currentFilters.historyPage,
            limit: 10,
          },
          controller.signal,
        )
      })
      .then((data) => {
        if (!active) return
        setHistoryRows(data.items || [])
        setHistoryPagination(
          data.pagination || { page: 1, limit: 10, total: 0, totalPages: 1 },
        )
        setHistoryError('')
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setHistoryRows([])
          setHistoryPagination({ page: 1, limit: 10, total: 0, totalPages: 1 })
          setHistoryError(FRIENDLY_LOAD_ERROR)
        }
      })
      .finally(() => {
        if (active) setIsLoadingHistory(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [
    activeFrequency,
    debouncedSearch,
    currentFilters.historyDateFrom,
    currentFilters.historyDateTo,
    currentFilters.historyPage,
    refreshTick,
  ])

  const retryLoad = () => {
    setActionError('')
    setRefreshTick((t) => t + 1)
  }

  const handlePaymentSuccess = (response) => {
    setCollectModal((prev) => ({ ...prev, open: false }))
    setActionBanner({
      tone: 'info',
      title: 'Payment Recorded',
      message: response.message,
    })
    if (response.receipt) {
      setActiveReceipt(response.receipt)
    }
    setRefreshTick((t) => t + 1)
  }

  const handleAssignCollector = async (loanId, payload) => {
    const response = await assignLoanCollector(loanId, payload)
    setActionBanner({
      tone: 'info',
      title: 'Collector Assigned',
      message: response.message,
    })
    setRefreshTick((t) => t + 1)
  }

  const handleViewReceipt = async (item) => {
    setActionError('')
    try {
      const data = await getPaymentReceipt(item.id)
      setActiveReceipt(data.receipt)
    } catch (error) {
      setActionError(
        extractApiError(error, 'Unable to load payment receipt. Please try again.'),
      )
    }
  }

  const hasFilters =
    Boolean(currentFilters.searchInput) ||
    Boolean(currentFilters.dueDate) ||
    currentFilters.status !== 'all' ||
    currentFilters.collector !== 'all' ||
    Boolean(currentFilters.historyDateFrom) ||
    Boolean(currentFilters.historyDateTo)

  const resetFilters = () => {
    setFiltersByTab((prev) => ({
      ...prev,
      [activeFrequency]: createInitialTabFilters(),
    }))
    setDebouncedSearch('')
  }

  return (
    <AdminLayout title="Collections">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Collections</h2>
        </div>

        {/* Daily / Weekly / Monthly Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Collection frequency tabs"
          className={APP_UI.tabList}
        >
          {FREQUENCY_TABS.map((tab) => {
            const active = activeFrequency === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveFrequency(tab.key)
                  setDebouncedSearch(filtersByTab[tab.key].searchInput.trim())
                }}
                className={active ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        {/* Frequency Summary Metrics */}
        <section
          aria-label={`${activeTabMeta.label} collections metrics`}
          className={APP_UI.kpiGrid5}
        >
          <SummaryCard label={activeTabMeta.dueLabel} value={summary?.periodDue} />
          <SummaryCard
            label={activeTabMeta.collectedLabel}
            value={summary?.collectedInPeriod}
          />
          <SummaryCard
            label="Pending Collection"
            value={summary?.pendingCollection}
          />
          <SummaryCard label="Overdue Amount" value={summary?.overdueAmount} />
          <SummaryCard
            label="Advance Payments"
            value={summary?.advancePayments}
          />
        </section>

        {loadError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#111111] bg-white px-4 py-3 text-sm text-[#111111]"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle
                className="h-4 w-4 shrink-0 text-[#111111]"
                aria-hidden="true"
              />
              <span className="font-medium">{loadError}</span>
            </div>
            <button
              type="button"
              onClick={retryLoad}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#111111] px-3 text-xs font-medium text-white hover:bg-[#262626]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : null}

        {actionError ? (
          <StatusBanner
            tone="error"
            title="Action failed"
            message={actionError}
          />
        ) : null}

        {actionBanner ? (
          <StatusBanner
            tone={actionBanner.tone}
            title={actionBanner.title}
            message={actionBanner.message}
          />
        ) : null}

        {/* Search & Filters (independent per frequency tab) */}
        <div className={APP_UI.filterBar}>
          <div className="relative w-full sm:min-w-[200px] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
              aria-hidden="true"
            />
            <input
              id="collection-search-input"
              type="search"
              aria-label="Search collections"
              placeholder="Search..."
              value={currentFilters.searchInput}
              onChange={(e) =>
                updateCurrentTabFilter({
                  searchInput: e.target.value,
                  page: 1,
                  historyPage: 1,
                })
              }
              className={APP_UI.filterSearch}
            />
            {currentFilters.searchInput ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() =>
                  updateCurrentTabFilter({
                    searchInput: '',
                    page: 1,
                    historyPage: 1,
                  })
                }
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111111]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className={APP_UI.filterGroup}>
            <input
              id="collection-due-date-filter"
              type="date"
              aria-label="Filter by due date"
              value={currentFilters.dueDate}
              onChange={(e) =>
                updateCurrentTabFilter({ dueDate: e.target.value, page: 1 })
              }
              className={APP_UI.filterDate}
            />

            <select
              id="collection-status-filter"
              aria-label="Filter by payment status"
              value={currentFilters.status}
              onChange={(e) =>
                updateCurrentTabFilter({ status: e.target.value, page: 1 })
              }
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Statuses</option>
              {STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            {!isCollectorUser ? (
              <select
                id="collection-collector-filter"
                aria-label="Filter by assigned collector"
                value={currentFilters.collector}
                onChange={(e) =>
                  updateCurrentTabFilter({ collector: e.target.value, page: 1 })
                }
                className={APP_UI.filterSelectAuto}
              >
                <option value="all">All Collectors</option>
                <option value="unassigned">Unassigned</option>
                {(metadata.collectors || []).map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.fullName}
                  </option>
                ))}
              </select>
            ) : null}

            {hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className={APP_UI.filterReset}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </button>
            ) : null}
          </div>
        </div>

        {/* Installment Collection Table */}
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.mobileCardList}>
            {isLoadingList ? (
              <AppLoadingState message="Loading collection installments..." />
            ) : loadError ? (
              <AppErrorState message={loadError} onRetry={retryLoad} />
            ) : rows.length === 0 ? (
              <AppEmptyState
                icon={Wallet}
                message="No collection installments found."
              />
            ) : (
              rows.map((row) => (
                <div key={row.scheduleId} className={APP_UI.mobileCardItem}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold text-[#111111]">
                        {row.customerName}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
                        {row.customerMobile} ·{' '}
                        <Link
                          to={`${basePath}/loans/${row.loanId}`}
                          className="font-medium text-[#111111] underline decoration-[#D1D5DB] underline-offset-2"
                        >
                          {row.loanCode}
                        </Link>{' '}
                        · #{row.installmentNumber}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getScheduleStatusBadgeClass(
                        row.status,
                      )}`}
                    >
                      {row.status}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Due Date</dt>
                      <dd className="mt-0.5 text-[#111111]">
                        {formatLoanDate(row.dueDate)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">
                        Installment Amt
                      </dt>
                      <dd className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(row.installmentAmount)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Paid Amt</dt>
                      <dd className="mt-0.5 whitespace-nowrap tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(row.paidAmount)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">
                        Balance Amt
                      </dt>
                      <dd className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(row.balanceAmount)}
                      </dd>
                    </div>
                  </dl>

                  {row.status === 'Paid in Advance' && row.actualPaymentDate ? (
                    <p className="text-[11px] text-[#6B7280]">
                      Paid in advance on {formatLoanDate(row.actualPaymentDate)}
                    </p>
                  ) : null}

                  {(isStaff && row.loanStatus === 'Active' && row.balanceAmount > 0) ||
                  (isAdmin && row.loanStatus === 'Active') ? (
                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F3F4F6] pt-2.5">
                      {isStaff &&
                      row.loanStatus === 'Active' &&
                      row.balanceAmount > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setCollectModal((p) => ({
                              open: true,
                              item: row,
                              seq: p.seq + 1,
                            }))
                          }
                          className={APP_UI.rowBtnPrimary}
                        >
                          Collect Payment
                        </button>
                      ) : null}
                      {isAdmin && row.loanStatus === 'Active' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setAssignModal((p) => ({
                              open: true,
                              item: row,
                              seq: p.seq + 1,
                            }))
                          }
                          className={APP_UI.rowBtn}
                        >
                          <UserCheck
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            {row.assignedCollectorId
                              ? row.assignedCollectorName
                              : 'Assign'}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1040px] table-fixed border-collapse text-left">
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th className={APP_UI.tableHeadCell}>Customer Name</th>
                  <th className={APP_UI.tableHeadCell}>Mobile</th>
                  <th className={APP_UI.tableHeadCell}>Loan ID</th>
                  <th className={APP_UI.tableHeadCellCenter}>
                    Installment Number
                  </th>
                  <th className={APP_UI.tableHeadCell}>Due Date</th>
                  <th className={APP_UI.tableHeadCellRight}>
                    Installment Amount
                  </th>
                  <th className={APP_UI.tableHeadCellRight}>Paid Amount</th>
                  <th className={APP_UI.tableHeadCellRight}>Balance Amount</th>
                  <th className={APP_UI.tableHeadCell}>Status</th>
                  <th className={APP_UI.tableHeadCellRight}>Actions</th>
                </tr>
              </thead>
              <tbody className={APP_UI.tableBody}>
                {isLoadingList ? (
                  <tr>
                    <td colSpan={10} className="p-0">
                      <AppLoadingState message="Loading collection installments..." />
                    </td>
                  </tr>
                ) : loadError ? (
                  <tr>
                    <td colSpan={10} className="p-0">
                      <AppErrorState message={loadError} onRetry={retryLoad} />
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="p-0">
                      <AppEmptyState
                        icon={Wallet}
                        message="No collection installments found."
                      />
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.scheduleId} className={APP_UI.tableBodyRow}>
                      <td className={APP_UI.tableCellStrong}>
                        {row.customerName}
                      </td>
                      <td className="truncate px-4 py-3 font-mono text-[#4B5563]">
                        {row.customerMobile}
                      </td>
                      <td className="truncate px-4 py-3 font-mono font-medium text-[#111111]">
                        <Link
                          to={`${basePath}/loans/${row.loanId}`}
                          className="underline decoration-[#D1D5DB] underline-offset-2 hover:decoration-[#111111]"
                        >
                          {row.loanCode}
                        </Link>
                      </td>
                      <td className="truncate px-4 py-3 text-center font-medium text-[#111111]">
                        #{row.installmentNumber}
                      </td>
                      <td className={APP_UI.tableCell}>
                        {formatLoanDate(row.dueDate)}
                      </td>
                      <td className={APP_UI.tableCellAmount}>
                        {INR_FORMATTER.format(row.installmentAmount)}
                      </td>
                      <td className="truncate px-4 py-3 text-right tabular-nums text-[#4B5563]">
                        {INR_FORMATTER.format(row.paidAmount)}
                      </td>
                      <td className={APP_UI.tableCellAmount}>
                        {INR_FORMATTER.format(row.balanceAmount)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          title={
                            row.actualPaymentDate
                              ? `Paid on ${formatLoanDate(row.actualPaymentDate)}`
                              : undefined
                          }
                          className={`inline-flex max-w-full truncate items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getScheduleStatusBadgeClass(
                            row.status,
                          )}`}
                        >
                          {row.status}
                        </span>
                        {row.status === 'Paid in Advance' && row.actualPaymentDate ? (
                          <span className="mt-0.5 block text-[11px] text-[#6B7280]">
                            Paid {formatLoanDate(row.actualPaymentDate)}
                          </span>
                        ) : null}
                      </td>
                      <td className={APP_UI.tableCellActions}>
                        <div className={APP_UI.tableActionsWrap}>
                          {isStaff &&
                          row.loanStatus === 'Active' &&
                          row.balanceAmount > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setCollectModal((p) => ({
                                  open: true,
                                  item: row,
                                  seq: p.seq + 1,
                                }))
                              }
                              className={APP_UI.rowBtnPrimary}
                            >
                              Collect Payment
                            </button>
                          ) : null}
                          {isAdmin && row.loanStatus === 'Active' ? (
                            <button
                              type="button"
                              title={`Collector: ${row.assignedCollectorName}`}
                              onClick={() =>
                                setAssignModal((p) => ({
                                  open: true,
                                  item: row,
                                  seq: p.seq + 1,
                                }))
                              }
                              className={APP_UI.rowBtn}
                            >
                              <UserCheck
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              <span className="truncate">
                                {row.assignedCollectorId
                                  ? row.assignedCollectorName
                                  : 'Assign'}
                              </span>
                            </button>
                          ) : null}
                          {(!isStaff || row.balanceAmount <= 0 || row.loanStatus !== 'Active') &&
                          (!isAdmin || row.loanStatus !== 'Active') ? (
                            <span className="text-[#9CA3AF]">—</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {!loadError && pagination.total > 0 ? (
            <div className={APP_UI.paginationBar}>
              <p>
                Showing{' '}
                <span className="font-medium text-[#111111]">
                  {(pagination.page - 1) * pagination.limit + 1}
                </span>{' '}
                to{' '}
                <span className="font-medium text-[#111111]">
                  {Math.min(pagination.page * pagination.limit, pagination.total)}
                </span>{' '}
                of{' '}
                <span className="font-medium text-[#111111]">
                  {pagination.total}
                </span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() =>
                    updateCurrentTabFilter({
                      page: Math.max(1, currentFilters.page - 1),
                    })
                  }
                  className={APP_UI.rowBtn}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <span className="px-2 font-medium text-[#111111]">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() =>
                    updateCurrentTabFilter({
                      page: Math.min(
                        pagination.totalPages,
                        currentFilters.page + 1,
                      ),
                    })
                  }
                  className={APP_UI.rowBtn}
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </section>

        {/* Frequency-scoped Payment History & Receipt Access */}
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.sectionCardHeader}>
            <h3 className="text-sm font-semibold text-[#111111]">
              Payment History ({activeTabMeta.label})
            </h3>
            <div className={APP_UI.filterGroup}>
              <input
                type="date"
                aria-label="Payment history from date"
                value={currentFilters.historyDateFrom}
                onChange={(e) =>
                  updateCurrentTabFilter({
                    historyDateFrom: e.target.value,
                    historyPage: 1,
                  })
                }
                className={APP_UI.filterDate}
              />
              <input
                type="date"
                aria-label="Payment history to date"
                value={currentFilters.historyDateTo}
                onChange={(e) =>
                  updateCurrentTabFilter({
                    historyDateTo: e.target.value,
                    historyPage: 1,
                  })
                }
                className={APP_UI.filterDate}
              />
            </div>
          </div>

          <div className={APP_UI.mobileCardList}>
            {isLoadingHistory ? (
              <AppLoadingState message="Loading payment history..." />
            ) : historyError ? (
              <AppErrorState message={historyError} onRetry={retryLoad} />
            ) : historyRows.length === 0 ? (
              <AppEmptyState
                icon={FileText}
                message="No payment records found."
              />
            ) : (
              historyRows.map((item) => (
                <div key={item.id} className={APP_UI.mobileCardItem}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold text-[#111111]">
                        {item.customerName}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] font-medium text-[#6B7280]">
                        {item.receiptNumber} ·{' '}
                        <Link
                          to={`${basePath}/loans/${item.loanId}`}
                          className="text-[#111111] underline decoration-[#D1D5DB] underline-offset-2"
                        >
                          {item.loanCode}
                        </Link>
                      </p>
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-[#111111]">
                      {INR_FORMATTER.format(item.paymentAmount)}
                    </span>
                  </div>

                  <dl className="grid grid-cols-1 gap-2 text-xs min-[420px]:grid-cols-3">
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">
                        Payment Date
                      </dt>
                      <dd className="mt-0.5 text-[#111111]">
                        {formatLoanDate(item.paymentDate)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Method</dt>
                      <dd className="mt-0.5 text-[#111111]">
                        {item.paymentMethod}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">
                        Recorded By
                      </dt>
                      <dd className="mt-0.5 text-[#111111]">
                        {item.recordedByName}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex justify-end border-t border-[#F3F4F6] pt-2.5">
                    <button
                      type="button"
                      onClick={() => handleViewReceipt(item)}
                      className={APP_UI.rowBtn}
                    >
                      <FileText
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      View Receipt
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[880px] table-fixed border-collapse text-left">
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th className={APP_UI.tableHeadCell}>Receipt Number</th>
                  <th className={APP_UI.tableHeadCell}>Customer Name</th>
                  <th className={APP_UI.tableHeadCell}>Loan ID</th>
                  <th className={APP_UI.tableHeadCell}>Payment Date</th>
                  <th className={APP_UI.tableHeadCellRight}>Payment Amount</th>
                  <th className={APP_UI.tableHeadCell}>Payment Method</th>
                  <th className={APP_UI.tableHeadCell}>Recorded By</th>
                  <th className={APP_UI.tableHeadCellRight}>Action</th>
                </tr>
              </thead>
              <tbody className={APP_UI.tableBody}>
                {isLoadingHistory ? (
                  <tr>
                    <td colSpan={8} className="p-0">
                      <AppLoadingState message="Loading payment history..." />
                    </td>
                  </tr>
                ) : historyError ? (
                  <tr>
                    <td colSpan={8} className="p-0">
                      <AppErrorState message={historyError} onRetry={retryLoad} />
                    </td>
                  </tr>
                ) : historyRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-0">
                      <AppEmptyState
                        icon={FileText}
                        message="No payment records found."
                      />
                    </td>
                  </tr>
                ) : (
                  historyRows.map((item) => (
                    <tr key={item.id} className={APP_UI.tableBodyRow}>
                      <td className="truncate px-4 py-3 font-mono font-semibold text-[#111111]">
                        {item.receiptNumber}
                      </td>
                      <td className={APP_UI.tableCellStrong}>
                        {item.customerName}
                      </td>
                      <td className="truncate px-4 py-3 font-mono font-medium text-[#111111]">
                        <Link
                          to={`${basePath}/loans/${item.loanId}`}
                          className="underline decoration-[#D1D5DB] underline-offset-2 hover:decoration-[#111111]"
                        >
                          {item.loanCode}
                        </Link>
                      </td>
                      <td className={APP_UI.tableCell}>
                        {formatLoanDate(item.paymentDate)}
                      </td>
                      <td className={APP_UI.tableCellAmount}>
                        {INR_FORMATTER.format(item.paymentAmount)}
                      </td>
                      <td className={APP_UI.tableCell}>
                        {item.paymentMethod}
                      </td>
                      <td className={APP_UI.tableCell}>
                        {item.recordedByName}
                      </td>
                      <td className={APP_UI.tableCellActions}>
                        <button
                          type="button"
                          onClick={() => handleViewReceipt(item)}
                          className={APP_UI.rowBtn}
                        >
                          <FileText
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate">View Receipt</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {!historyError && historyPagination.totalPages > 1 ? (
            <div className={APP_UI.paginationBar}>
              <p>
                Total:{' '}
                <span className="font-medium text-[#111111]">
                  {historyPagination.total}
                </span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={historyPagination.page <= 1}
                  onClick={() =>
                    updateCurrentTabFilter({
                      historyPage: Math.max(1, currentFilters.historyPage - 1),
                    })
                  }
                  className={APP_UI.rowBtn}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <span className="px-2 font-medium text-[#111111]">
                  Page {historyPagination.page} of {historyPagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={
                    historyPagination.page >= historyPagination.totalPages
                  }
                  onClick={() =>
                    updateCurrentTabFilter({
                      historyPage: Math.min(
                        historyPagination.totalPages,
                        currentFilters.historyPage + 1,
                      ),
                    })
                  }
                  className={APP_UI.rowBtn}
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      {collectModal.open && collectModal.item ? (
        <CollectPaymentModal
          key={collectModal.seq}
          isOpen
          installment={collectModal.item}
          paymentMethods={metadata.paymentMethods || []}
          onClose={() => setCollectModal((prev) => ({ ...prev, open: false }))}
          onSubmitPayment={recordCollectionPayment}
          onSuccess={handlePaymentSuccess}
        />
      ) : null}

      {assignModal.open && assignModal.item ? (
        <LoanCollectorAssignModal
          key={assignModal.seq}
          isOpen
          loanItem={assignModal.item}
          staffUsers={metadata.collectors || []}
          onClose={() => setAssignModal((prev) => ({ ...prev, open: false }))}
          onAssign={handleAssignCollector}
        />
      ) : null}

      <PaymentReceiptModal
        receipt={activeReceipt}
        onClose={() => setActiveReceipt(null)}
      />
    </AdminLayout>
  )
}
