import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Plus,
  Search,
  Wallet,
  X,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import CustomerLoansView from '../components/loans/CustomerLoansView'
import LoanFormModal from '../components/loans/LoanFormModal'
import { AppEmptyState, AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import { createLoan, listLoans } from '../services/loanService'
import {
  formatLoanDate,
  INR_FORMATTER,
  LOAN_STATUS_OPTIONS,
} from '../utils/loanFormat'
import { getPortalBasePath, hasUserPermission } from '../utils/portalPaths'

function StaffLoansPage() {
  const navigate = useNavigate()
  const { user } = useAuth()

  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [loanTypeFilter, setLoanTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [collectorFilter, setCollectorFilter] = useState('all')
  const [page, setPage] = useState(1)

  const [loans, setLoans] = useState([])
  const [metadata, setMetadata] = useState({
    loanTypes: [],
    interestTypes: [],
    repaymentFrequencies: [],
    paymentMethods: [],
    documentTypes: [],
    collectors: [],
    loanConfig: { guarantorMode: 'optional' },
  })
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  })

  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [actionBanner, setActionBanner] = useState(null)
  const [modalSeq, setModalSeq] = useState({ open: false, seq: 0 })

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    listLoans(
      {
        search: debouncedSearch,
        loanTypeId: loanTypeFilter,
        status: statusFilter,
        assignedCollectorId: collectorFilter,
        page,
        limit: 15,
      },
      controller.signal,
    )
      .then((data) => {
        if (!active) return
        setLoans(data.items || [])
        if (data.metadata) setMetadata(data.metadata)
        setPagination(
          data.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 },
        )
        setErrorMessage('')
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setErrorMessage(extractApiError(error, 'Failed to load loan records.'))
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [debouncedSearch, loanTypeFilter, statusFilter, collectorFilter, page])

  const reloadLoans = async () => {
    const data = await listLoans({
      search: debouncedSearch,
      loanTypeId: loanTypeFilter,
      status: statusFilter,
      assignedCollectorId: collectorFilter,
      page,
      limit: 15,
    })
    setLoans(data.items || [])
    if (data.metadata) setMetadata(data.metadata)
    setPagination(
      data.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 },
    )
  }

  const handleCreateLoan = async (payload) => {
    const response = await createLoan(payload)
    setModalSeq((prev) => ({ ...prev, open: false }))
    setActionBanner({
      tone: 'info',
      title: payload.submitForApproval
        ? 'Submitted for Approval'
        : 'Draft Saved',
      message: response.message,
    })
    await reloadLoans()
  }

  const clearFilters = () => {
    setSearchInput('')
    setDebouncedSearch('')
    setLoanTypeFilter('all')
    setStatusFilter('all')
    setCollectorFilter('all')
    setPage(1)
  }

  const hasActiveFilters =
    Boolean(debouncedSearch) ||
    loanTypeFilter !== 'all' ||
    statusFilter !== 'all' ||
    collectorFilter !== 'all'

  const canCreateLoan =
    user?.role === 'Admin' || hasUserPermission(user, 'loans.create')
  const isCollectorUser = user?.role === 'Collector'
  const basePath = getPortalBasePath(user?.role)

  return (
    <AdminLayout title="Loans">
      <div className={APP_UI.pageContainer}>
        {/* Page Heading + Add Loan */}
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Loans</h2>

          {canCreateLoan ? (
            <button
              type="button"
              onClick={() =>
                setModalSeq((prev) => ({ open: true, seq: prev.seq + 1 }))
              }
              className={APP_UI.btnPrimary}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Loan
            </button>
          ) : null}
        </div>

        {errorMessage ? (
          <StatusBanner
            tone="error"
            title="Unable to load loans"
            message={errorMessage}
          />
        ) : null}

        {actionBanner ? (
          <StatusBanner
            tone={actionBanner.tone}
            title={actionBanner.title}
            message={actionBanner.message}
          />
        ) : null}

        {/* Search & Filters */}
        <div className={APP_UI.filterBar}>
          <div className="relative w-full sm:min-w-[200px] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
              aria-hidden="true"
            />
            <input
              id="loan-search-input"
              type="search"
              aria-label="Search loans"
              placeholder="Search..."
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
              aria-label="Filter by Loan Type"
              value={loanTypeFilter}
              onChange={(e) => {
                setLoanTypeFilter(e.target.value)
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Loan Types</option>
              {(metadata.loanTypes || []).map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {lt.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Loan Status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Statuses</option>
              {LOAN_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            {!isCollectorUser ? (
              <select
                aria-label="Filter by Assigned Collector"
                value={collectorFilter}
                onChange={(e) => {
                  setCollectorFilter(e.target.value)
                  setPage(1)
                }}
                className={APP_UI.filterSelectAuto}
              >
                <option value="all">All Collectors</option>
                <option value="assigned">Assigned</option>
                <option value="unassigned">Unassigned</option>
                {(metadata.collectors || []).map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.fullName}
                  </option>
                ))}
              </select>
            ) : null}

            {hasActiveFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className={APP_UI.filterReset}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </button>
            ) : null}
          </div>
        </div>

        {/* Loan Records Table */}
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.mobileCardList}>
            {isLoading ? (
              <AppLoadingState message="Loading loans..." />
            ) : loans.length === 0 ? (
              <AppEmptyState icon={Wallet} message="No loan records found" />
            ) : (
              loans.map((loan) => (
                <div key={loan.id} className={APP_UI.mobileCardItem}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold text-[#111111]">
                        {loan.customerName}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] font-semibold text-[#6B7280]">
                        {loan.loanCode} · {loan.loanTypeName}
                      </p>
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-[#111111]">
                      {INR_FORMATTER.format(loan.principalAmount)}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Total Paid</dt>
                      <dd className="mt-0.5 whitespace-nowrap font-medium tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(loan.totalPaid)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Balance</dt>
                      <dd className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(loan.outstandingAmount)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Overdue</dt>
                      <dd className="mt-0.5 whitespace-nowrap font-medium tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(loan.overdueAmount)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">
                        Installments · Date
                      </dt>
                      <dd className="mt-0.5 tabular-nums text-[#111111]">
                        {loan.numberOfInstallments} ·{' '}
                        {formatLoanDate(loan.loanStartDate)}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[11px] text-[#6B7280]">
                        Assigned Collector
                      </dt>
                      <dd className="mt-0.5 text-[#111111]">
                        {loan.assignedCollectorName || 'Unassigned'}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex justify-end border-t border-[#F3F4F6] pt-2.5">
                    <button
                      type="button"
                      onClick={() => navigate(`${basePath}/loans/${loan.id}`)}
                      className={APP_UI.rowBtn}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      View
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="hidden w-full overflow-x-auto md:block">
            <table className="w-full min-w-[1380px] table-fixed border-collapse text-center">
              <colgroup>
                <col className="w-[14%]" />
                <col className="w-[8%]" />
                <col className="w-[9%]" />
                <col className="w-[11%]" />
                <col className="w-[9%]" />
                <col className="w-[8%]" />
                <col className="w-[9.5%]" />
                <col className="w-[9.5%]" />
                <col className="w-[7%]" />
                <col className="w-[8%]" />
                <col className="w-[7%]" />
              </colgroup>
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Customer Name
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Loan ID
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Loan Type
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Assigned Collector
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Loan Amount
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Total Paid
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Balance Amount
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Overdue Amount
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Installments
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Loan Date
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className={APP_UI.tableBody}>
                {isLoading ? (
                  <tr>
                    <td colSpan={11} className="p-0">
                      <AppLoadingState message="Loading loans..." />
                    </td>
                  </tr>
                ) : loans.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-0">
                      <AppEmptyState
                        icon={Wallet}
                        message="No loan records found"
                      />
                    </td>
                  </tr>
                ) : (
                  loans.map((loan) => (
                    <tr
                      key={loan.id}
                      className="h-14 transition-colors hover:bg-[#FAFAFA]"
                    >
                      <td className="px-4 py-3 text-center align-middle font-medium text-[#111111]">
                        <span className="inline-block leading-snug">
                          {loan.customerName}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center align-middle font-mono font-semibold text-[#111111]">
                        {loan.loanCode}
                      </td>
                      <td className="px-4 py-3 text-center align-middle text-[#4B5563]">
                        <span className="inline-block leading-snug">
                          {loan.loanTypeName}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center align-middle text-[#4B5563]">
                        <span className="inline-block leading-snug">
                          {loan.assignedCollectorName || 'Unassigned'}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center align-middle font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(loan.principalAmount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center align-middle tabular-nums text-[#4B5563]">
                        {INR_FORMATTER.format(loan.totalPaid)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center align-middle font-semibold tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(loan.outstandingAmount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center align-middle font-medium tabular-nums text-[#111111]">
                        {INR_FORMATTER.format(loan.overdueAmount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center align-middle tabular-nums text-[#4B5563]">
                        {loan.numberOfInstallments}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center align-middle tabular-nums text-[#4B5563]">
                        {formatLoanDate(loan.loanStartDate)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center align-middle">
                        <div className="flex justify-center">
                          <button
                            type="button"
                            onClick={() => navigate(`${basePath}/loans/${loan.id}`)}
                            className={APP_UI.rowBtn}
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            View
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {pagination.total > 0 ? (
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
                </span>{' '}
                loans
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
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
                    setPage((prev) => Math.min(pagination.totalPages, prev + 1))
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

      {modalSeq.open ? (
        <LoanFormModal
          key={modalSeq.seq}
          isOpen
          mode="create"
          metadata={metadata}
          onClose={() => setModalSeq((prev) => ({ ...prev, open: false }))}
          onSave={handleCreateLoan}
        />
      ) : null}
    </AdminLayout>
  )
}

export default function LoansPage() {
  const { user } = useAuth()
  if (user?.role === 'Customer') {
    return <CustomerLoansView />
  }
  return <StaffLoansPage />
}
