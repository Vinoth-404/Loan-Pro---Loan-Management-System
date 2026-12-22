import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react'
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
import { listCustomers } from '../services/customerService'
import { formatLoanDate as formatDate } from '../utils/loanFormat'

const KYC_FILTER_OPTIONS = [
  { value: 'all', label: 'All KYC' },
  { value: 'Not Submitted', label: 'Not Submitted' },
  { value: 'Manual Review', label: 'Pending Review' },
  { value: 'Pending Verification', label: 'Pending Verification' },
  { value: 'Verified', label: 'Manually Verified' },
  { value: 'Rejected', label: 'Rejected' },
]

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'Active', label: 'Active' },
  { value: 'Inactive', label: 'Inactive' },
]

const COLUMN_COUNT = 5
const COL_WIDTH = `${100 / COLUMN_COUNT}%`

export default function MyCustomersPage() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()

  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [kycFilter, setKycFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [reloadTick, setReloadTick] = useState(0)

  const [customers, setCustomers] = useState([])
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  })
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')

  const isCustomerUser = user?.role === 'Customer'

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    if (isCustomerUser) return undefined

    let active = true
    const controller = new AbortController()

    listCustomers(
      {
        search: debouncedSearch,
        kycStatus: kycFilter,
        accountStatus: statusFilter,
        page,
        limit: 15,
      },
      controller.signal,
    )
      .then((data) => {
        if (!active) return
        setCustomers(data.items || [])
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
          setErrorMessage(
            extractApiError(error, 'Failed to load assigned customers.'),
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
  }, [debouncedSearch, kycFilter, statusFilter, page, reloadTick, isCustomerUser])

  if (isCustomerUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white px-4 text-[#111111]">
        <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] bg-white p-8 text-center">
          <div
            className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#111111] bg-[#111111] text-white"
            aria-hidden="true"
          >
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-semibold text-[#111111]">
            Access Denied
          </h1>
          <p className="mt-1.5 text-sm text-[#4B5563]">
            Your account ({user.role}) does not have permission to view this page.
          </p>
          <button
            type="button"
            onClick={async () => {
              await signOut()
              navigate('/', { replace: true })
            }}
            className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626]"
          >
            Sign Out
          </button>
        </div>
      </div>
    )
  }

  const clearFilters = () => {
    setIsLoading(true)
    setSearchInput('')
    setDebouncedSearch('')
    setKycFilter('all')
    setStatusFilter('all')
    setPage(1)
  }

  const hasActiveFilters =
    Boolean(searchInput) || kycFilter !== 'all' || statusFilter !== 'all'

  return (
    <AdminLayout title="My Customers">
      <div className={APP_UI.pageContainer}>
        {errorMessage ? (
          <StatusBanner
            tone="error"
            title="Customer loading error"
            message={errorMessage}
          />
        ) : null}

        {/* Search & Filters */}
        <div className={APP_UI.filterBar}>
          <div className="relative w-full sm:min-w-[200px] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
              aria-hidden="true"
            />
            <label htmlFor="my-customers-search" className="sr-only">
              Search assigned customers
            </label>
            <input
              id="my-customers-search"
              type="search"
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
            <label htmlFor="my-customers-kyc" className="sr-only">
              Filter by KYC status
            </label>
            <select
              id="my-customers-kyc"
              value={kycFilter}
              onChange={(e) => {
                setIsLoading(true)
                setKycFilter(e.target.value)
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              {KYC_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label htmlFor="my-customers-status" className="sr-only">
              Filter by account status
            </label>
            <select
              id="my-customers-status"
              value={statusFilter}
              onChange={(e) => {
                setIsLoading(true)
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              {STATUS_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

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

        {/* Assigned Customer List */}
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.mobileCardList}>
            {isLoading ? (
              <AppLoadingState message="Loading assigned customers..." />
            ) : errorMessage && customers.length === 0 ? (
              <AppErrorState
                message={errorMessage}
                onRetry={() => {
                  setIsLoading(true)
                  setReloadTick((t) => t + 1)
                }}
              />
            ) : customers.length === 0 ? (
              <AppEmptyState icon={Users} message="No assigned customers found" />
            ) : (
              customers.map((customer) => (
                <div key={customer.id} className={APP_UI.mobileCardItem}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold text-[#111111]">
                        {customer.fullName}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] font-medium text-[#6B7280]">
                        {customer.customerCode} · {customer.mobileNumber}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 border-t border-[#F3F4F6] pt-2.5 text-xs">
                    <span className="text-[#6B7280]">
                      Assigned: {formatDate(customer.assignedAt || customer.createdAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/dashboard/customers/${customer.id}`)
                      }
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

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[780px] table-fixed border-collapse text-center">
              <colgroup>
                {Array.from({ length: COLUMN_COUNT }, (_, idx) => (
                  <col key={idx} style={{ width: COL_WIDTH }} />
                ))}
              </colgroup>
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th className={APP_UI.tableHeadCellCenter}>Customer ID</th>
                  <th className={APP_UI.tableHeadCellCenter}>Customer Name</th>
                  <th className={APP_UI.tableHeadCellCenter}>Mobile Number</th>
                  <th className={APP_UI.tableHeadCellCenter}>Assigned Date</th>
                  <th className={APP_UI.tableHeadCellCenter}>Actions</th>
                </tr>
              </thead>
              <tbody className={APP_UI.tableBody}>
                {isLoading ? (
                  <tr>
                    <td colSpan={COLUMN_COUNT} className="p-0">
                      <AppLoadingState message="Loading assigned customers..." />
                    </td>
                  </tr>
                ) : errorMessage && customers.length === 0 ? (
                  <tr>
                    <td colSpan={COLUMN_COUNT} className="p-0">
                      <AppErrorState
                        message={errorMessage}
                        onRetry={() => {
                          setIsLoading(true)
                          setReloadTick((t) => t + 1)
                        }}
                      />
                    </td>
                  </tr>
                ) : customers.length === 0 ? (
                  <tr>
                    <td colSpan={COLUMN_COUNT} className="p-0">
                      <AppEmptyState
                        icon={Users}
                        message="No assigned customers found"
                      />
                    </td>
                  </tr>
                ) : (
                  customers.map((customer) => (
                    <tr key={customer.id} className={APP_UI.tableBodyRow}>
                      <td className="truncate px-4 py-3 text-center font-mono font-medium text-[#111111]">
                        {customer.customerCode}
                      </td>
                      <td className="truncate px-4 py-3 text-center font-medium text-[#111111]">
                        {customer.fullName}
                      </td>
                      <td className="truncate px-4 py-3 text-center tabular-nums text-[#4B5563]">
                        {customer.mobileNumber}
                      </td>
                      <td className="truncate px-4 py-3 text-center text-[#4B5563]">
                        {formatDate(customer.assignedAt || customer.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="flex items-center justify-center">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/dashboard/customers/${customer.id}`)
                            }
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
                customers
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1 || isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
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
                  disabled={pagination.page >= pagination.totalPages || isLoading}
                  onClick={() =>
                    setPage((p) => Math.min(pagination.totalPages, p + 1))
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
    </AdminLayout>
  )
}
