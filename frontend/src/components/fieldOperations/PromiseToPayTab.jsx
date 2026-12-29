import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, Plus, Search, XCircle } from 'lucide-react'
import {
  cancelPromiseToPay,
  createPromiseToPay,
  getPromisesToPay,
} from '../../services/fieldOperationsService'
import { extractApiError } from '../../services/api'
import { formatLoanDate, INR_FORMATTER } from '../../utils/loanFormat'
import { getCollectorTodayYmd } from '../../utils/collectorPortalData'
import { AppEmptyState, AppErrorState, AppLoadingState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import CustomerLoanSelector from './CustomerLoanSelector'

const STATUS_PILLS = [
  { key: 'all', label: 'All' },
  { key: 'Pending', label: 'Pending' },
  { key: 'Partially Fulfilled', label: 'Partially Fulfilled' },
  { key: 'Fulfilled', label: 'Fulfilled' },
  { key: 'Missed', label: 'Missed' },
  { key: 'Cancelled', label: 'Cancelled' },
]

function getPromiseBadgeClass(status) {
  if (status === 'Fulfilled') return 'bg-[#111111] text-white'
  if (status === 'Pending' || status === 'Partially Fulfilled') {
    return 'border border-[#111111] bg-white text-[#111111]'
  }
  if (status === 'Missed') {
    return 'border border-[#111111] bg-[#F3F4F6] text-[#111111] font-semibold'
  }
  return 'border border-[#E5E7EB] bg-[#FAFAFA] text-[#6B7280]'
}

export default function PromiseToPayTab({
  collectors = [],
  isAdminOrManager = false,
  canViewCustomers = false,
  canViewLoans = false,
  canCreate = false,
  refreshToken = 0,
  onStatsChange,
}) {
  const [items, setItems] = useState([])
  const [statusCounts, setStatusCounts] = useState({})
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 })
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [banner, setBanner] = useState(null)

  const [statusFilter, setStatusFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [collectorFilter, setCollectorFilter] = useState('all')
  const [page, setPage] = useState(1)

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [loanId, setLoanId] = useState('')
  const [selectedLoan, setSelectedLoan] = useState(null)
  const [promisedAmount, setPromisedAmount] = useState('')
  const [promisedDate, setPromisedDate] = useState(() => getCollectorTodayYmd())
  const [notes, setNotes] = useState('')
  const [cancellingId, setCancellingId] = useState(null)

  const todayYmd = getCollectorTodayYmd()

  const loadPromises = useCallback(
    async (signal) => {
      setIsLoading(true)
      setErrorMessage('')
      try {
        const res = await getPromisesToPay(
          {
            status: statusFilter,
            search: search.trim() || undefined,
            collectorId: isAdminOrManager ? collectorFilter : undefined,
            page,
            limit: 12,
          },
          signal
        )
        if (!signal?.aborted) {
          setItems(res?.items || [])
          setStatusCounts(res?.summary?.counts || {})
          setPagination(res?.pagination || { page: 1, totalPages: 1, total: 0 })
        }
      } catch (err) {
        if (!signal?.aborted) {
          setErrorMessage(extractApiError(err, 'Failed to load Promises-to-Pay.'))
        }
      } finally {
        if (!signal?.aborted) setIsLoading(false)
      }
    },
    [statusFilter, search, collectorFilter, page, isAdminOrManager]
  )

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (active) loadPromises(controller.signal)
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [loadPromises, refreshToken])

  const handleOpenModal = () => {
    setFormError('')
    setCustomerId('')
    setLoanId('')
    setSelectedLoan(null)
    setPromisedAmount('')
    setPromisedDate(todayYmd)
    setNotes('')
    setIsModalOpen(true)
  }

  const handleCreatePromise = async (e) => {
    e.preventDefault()
    if (!customerId || !loanId) {
      setFormError('Select a customer and an active loan.')
      return
    }
    const amt = Number(promisedAmount)
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormError('Enter a valid promised amount greater than zero.')
      return
    }
    setSubmitting(true)
    setFormError('')
    try {
      const res = await createPromiseToPay({
        customerId: Number(customerId),
        loanId: Number(loanId),
        promisedAmount: amt,
        promisedDate,
        notes: notes.trim(),
      })
      setIsModalOpen(false)
      setBanner({
        tone: 'info',
        message: res?.message || 'Promise-to-Pay logged in Pending status.',
      })
      loadPromises()
      onStatsChange?.()
    } catch (err) {
      setFormError(extractApiError(err, 'Failed to create Promise-to-Pay.'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancelPromise = async (promise) => {
    setCancellingId(promise.id)
    setBanner(null)
    try {
      const res = await cancelPromiseToPay(promise.id, {
        cancelReason: 'Cancelled from Field Operations workspace',
      })
      setBanner({
        tone: 'info',
        message: res?.message || 'Promise-to-Pay cancelled.',
      })
      loadPromises()
      onStatsChange?.()
    } catch (err) {
      setBanner({
        tone: 'error',
        message: extractApiError(err, 'Failed to cancel Promise-to-Pay.'),
      })
    } finally {
      setCancellingId(null)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <StatusBanner tone={banner?.tone} message={banner?.message} />

      <div className="flex flex-col gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={APP_UI.tabList}>
            {STATUS_PILLS.map((pill) => {
              const active = statusFilter === pill.key
              const count =
                pill.key === 'all'
                  ? Number(statusCounts.all || 0)
                  : Number(statusCounts[pill.key] || 0)
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(pill.key)
                    setPage(1)
                  }}
                  className={active ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive}
                >
                  <span>{pill.label}</span>
                  <span className="tabular-nums opacity-75">({count})</span>
                </button>
              )
            })}
          </div>

          {canCreate ? (
            <button
              type="button"
              onClick={handleOpenModal}
              className={APP_UI.btnPrimary}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Log Promise-to-Pay
            </button>
          ) : null}
        </div>

        <div className={APP_UI.filterGroup}>
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              placeholder="Search customer or loan code"
              className={APP_UI.filterSearch}
            />
          </div>

          {isAdminOrManager ? (
            <select
              aria-label="Filter promises by collector"
              value={collectorFilter}
              onChange={(e) => {
                setCollectorFilter(e.target.value)
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Collectors</option>
              {collectors.map((c) => (
                <option key={c.collectorId} value={c.collectorId}>
                  {c.collectorName}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      </div>

      <section className={APP_UI.sectionCard}>
        <div className={APP_UI.sectionCardHeader}>
          <h2 className="text-sm font-semibold text-[#111111]">
            Promise-to-Pay Register ({pagination.total || items.length})
          </h2>
          <span className="text-xs text-[#6B7280]">
            Fulfillment updates automatically from confirmed payments
          </span>
        </div>

        {isLoading ? (
          <AppLoadingState message="Loading promises..." />
        ) : errorMessage ? (
          <AppErrorState message={errorMessage} onRetry={() => loadPromises()} />
        ) : items.length === 0 ? (
          <AppEmptyState message="No Promise-to-Pay records found." />
        ) : (
          <>
            <div className={APP_UI.mobileCardList}>
              {items.map((p) => (
                <div key={p.id} className={APP_UI.mobileCardItem}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#111111]">
                        {p.customerName}
                      </p>
                      <p className="font-mono text-xs text-[#6B7280]">
                        {p.loanCode} · Due {formatLoanDate(p.promisedDate)}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${getPromiseBadgeClass(p.status)}`}
                    >
                      {p.status}
                    </span>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Promised</dt>
                      <dd className="font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(p.promisedAmount)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Paid</dt>
                      <dd className="font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(p.amountPaid)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Remaining</dt>
                      <dd className="font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(p.remainingAmount)}
                      </dd>
                    </div>
                  </dl>
                  {canCreate && (p.status === 'Pending' || p.status === 'Partially Fulfilled') ? (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={cancellingId === p.id}
                        onClick={() => handleCancelPromise(p)}
                        className={APP_UI.rowBtn}
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Cancel Promise
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[920px] border-collapse text-left">
                <thead>
                  <tr className={APP_UI.tableHeadRow}>
                    <th className={APP_UI.tableHeadCell}>Customer</th>
                    <th className={APP_UI.tableHeadCell}>Loan ID</th>
                    {isAdminOrManager ? (
                      <th className={APP_UI.tableHeadCell}>Collector</th>
                    ) : null}
                    <th className={APP_UI.tableHeadCellRight}>Promised Amount</th>
                    <th className={APP_UI.tableHeadCell}>Promised Date</th>
                    <th className={APP_UI.tableHeadCellRight}>Amount Paid</th>
                    <th className={APP_UI.tableHeadCellRight}>Remaining Amount</th>
                    <th className={APP_UI.tableHeadCell}>Promise Status</th>
                    <th className={APP_UI.tableHeadCell}>Notes</th>
                    <th className={APP_UI.tableHeadCellRight}>Action</th>
                  </tr>
                </thead>
                <tbody className={APP_UI.tableBody}>
                  {items.map((p) => (
                    <tr key={p.id} className={APP_UI.tableBodyRow}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#111111]">{p.customerName}</p>
                        <p className="text-[11px] text-[#6B7280]">{p.customerMobile || '—'}</p>
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-[#111111]">
                        {p.loanCode}
                      </td>
                      {isAdminOrManager ? (
                        <td className={APP_UI.tableCell}>{p.collectorName || '—'}</td>
                      ) : null}
                      <td className={APP_UI.tableCellAmount}>
                        {INR_FORMATTER.format(p.promisedAmount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-[#111111]">
                        {formatLoanDate(p.promisedDate)}
                      </td>
                      <td className={APP_UI.tableCellAmount}>
                        {INR_FORMATTER.format(p.amountPaid)}
                      </td>
                      <td className={APP_UI.tableCellAmount}>
                        {INR_FORMATTER.format(p.remainingAmount)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium ${getPromiseBadgeClass(p.status)}`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="max-w-[180px] truncate px-4 py-3 text-xs text-[#4B5563]" title={p.notes}>
                        {p.notes || '—'}
                      </td>
                      <td className={APP_UI.tableCellActions}>
                        {canCreate &&
                        (p.status === 'Pending' || p.status === 'Partially Fulfilled') ? (
                          <button
                            type="button"
                            disabled={cancellingId === p.id}
                            onClick={() => handleCancelPromise(p)}
                            className={APP_UI.rowBtn}
                          >
                            Cancel
                          </button>
                        ) : (
                          <span className="text-[#9CA3AF]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pagination.totalPages > 1 ? (
              <div className={APP_UI.paginationBar}>
                <span>
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className={APP_UI.rowBtn}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= pagination.totalPages}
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

      <ModalShell
        isOpen={isModalOpen}
        title="Log Promise-to-Pay"
        subtitle="Record a customer's committed payment amount and date."
        size="md"
        disabled={submitting}
        onClose={() => setIsModalOpen(false)}
      >
        <form onSubmit={handleCreatePromise} className={APP_UI.modalFormCompact}>
          <StatusBanner tone="error" message={formError} />

          <div className="flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3 text-xs text-[#4B5563]">
            <CalendarClock className="h-4 w-4 shrink-0 text-[#111111]" aria-hidden="true" />
            <span>
              Promises start as <strong>Pending</strong> and fulfill only when confirmed collections are recorded.
            </span>
          </div>

          <CustomerLoanSelector
            canViewCustomers={canViewCustomers}
            canViewLoans={canViewLoans}
            customerId={customerId}
            loanId={loanId}
            activeLoansOnly
            requireLoan
            onSelectCustomer={(nextId) => {
              setCustomerId(nextId)
              setLoanId('')
              setSelectedLoan(null)
            }}
            onSelectLoan={(nextLoanId, loanObj) => {
              setLoanId(nextLoanId)
              setSelectedLoan(loanObj)
            }}
          />
          {selectedLoan ? (
            <p className="-mt-2 text-[11px] text-[#6B7280]">
              Maximum allowed promise: {INR_FORMATTER.format(selectedLoan.outstandingAmount || 0)}
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#111111]">
                Promised Amount (₹) *
              </label>
              <input
                type="number"
                required
                min="1"
                step="0.01"
                max={selectedLoan ? Number(selectedLoan.outstandingAmount || 0) : undefined}
                value={promisedAmount}
                onChange={(e) => setPromisedAmount(e.target.value)}
                placeholder="0.00"
                className={APP_UI.filterControl + ' sm:w-full'}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#111111]">
                Promised Date *
              </label>
              <input
                type="date"
                required
                min={todayYmd}
                value={promisedDate}
                onChange={(e) => setPromisedDate(e.target.value)}
                className={APP_UI.filterControl + ' sm:w-full'}
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#111111]">
              Notes (Optional)
            </label>
            <textarea
              rows={2}
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any payment commitment remarks"
              className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setIsModalOpen(false)}
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={APP_UI.btnPrimary}
            >
              {submitting ? 'Saving...' : 'Create Promise'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  )
}
