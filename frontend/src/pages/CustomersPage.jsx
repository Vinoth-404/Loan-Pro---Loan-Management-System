import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Pencil,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react'
import CustomerCredentialsModal from '../components/customers/CustomerCredentialsModal'
import CustomerFormModal from '../components/customers/CustomerFormModal'
import AdminLayout from '../components/dashboard/AdminLayout'
import { AppEmptyState, AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import {
  createCustomer,
  listCustomers,
  updateCustomer,
} from '../services/customerService'
import { formatLoanDate as formatDate } from '../utils/loanFormat'
import { formatKycStatusLabel } from '../utils/kycValidation'
import { getPortalBasePath } from '../utils/portalPaths'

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

const ASSIGNMENT_STATUS_OPTIONS = [
  { value: 'all', label: 'All Assignments' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'unassigned', label: 'Unassigned' },
]

function KycBadge({ status }) {
  const isVerified = status === 'Verified'
  const isFailed = status === 'Failed' || status === 'Rejected' || status === 'Not Submitted'

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
        isVerified
          ? 'bg-[#111111] text-white'
          : isFailed
            ? 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
            : 'border border-[#111111] bg-white text-[#111111]'
      }`}
    >
      {formatKycStatusLabel(status)}
    </span>
  )
}

export default function CustomersPage() {
  const { user } = useAuth()
  const basePath = getPortalBasePath(user?.role)
  const navigate = useNavigate()

  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [kycFilter, setKycFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [assignmentFilter, setAssignmentFilter] = useState('all')
  const [collectorFilter, setCollectorFilter] = useState('all')
  const [page, setPage] = useState(1)

  const [customers, setCustomers] = useState([])
  const [summary, setSummary] = useState({
    totalCustomers: 0,
    unassignedCustomers: 0,
  })
  const [collectors, setCollectors] = useState([])
  const [documentTypes, setDocumentTypes] = useState([])
  const [actorPermissions, setActorPermissions] = useState({
    canCreate: false,
    canEdit: false,
    canToggleStatus: false,
    canAssignCollector: false,
    canManageCredentials: false,
    canViewCredentials: false,
    canGenerateCredentials: false,
    canResetCredentials: false,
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

  const [modalState, setModalState] = useState({
    isOpen: false,
    mode: 'create',
    customer: null,
    openSeq: 0,
  })
  const [credentialsModal, setCredentialsModal] = useState({
    isOpen: false,
    customer: null,
    loginCredentials: null,
  })

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const loadCustomers = useCallback(
    async (signal) => {
      try {
        const data = await listCustomers(
          {
            search: debouncedSearch,
            kycStatus: kycFilter,
            accountStatus: statusFilter,
            assignmentStatus: assignmentFilter,
            assignedCollectorId: collectorFilter,
            page,
            limit: 15,
          },
          signal,
        )
        setCustomers(data.items || [])
        if (data.summary) setSummary(data.summary)
        setCollectors(data.collectors || [])
        setDocumentTypes(data.documentTypes || [])
        if (data.actorPermissions) setActorPermissions(data.actorPermissions)
        setPagination(
          data.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 },
        )
        setErrorMessage('')
      } catch (error) {
        if (error.name !== 'CanceledError' && error.name !== 'AbortError') {
          setErrorMessage(
            extractApiError(error, 'Failed to load customer records.'),
          )
        }
      } finally {
        setIsLoading(false)
      }
    },
    [
      debouncedSearch,
      kycFilter,
      statusFilter,
      assignmentFilter,
      collectorFilter,
      page,
    ],
  )

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    listCustomers(
      {
        search: debouncedSearch,
        kycStatus: kycFilter,
        accountStatus: statusFilter,
        assignmentStatus: assignmentFilter,
        assignedCollectorId: collectorFilter,
        page,
        limit: 15,
      },
      controller.signal,
    )
      .then((data) => {
        if (!active) return
        setCustomers(data.items || [])
        if (data.summary) setSummary(data.summary)
        setCollectors(data.collectors || [])
        setDocumentTypes(data.documentTypes || [])
        if (data.actorPermissions) setActorPermissions(data.actorPermissions)
        setDocumentTypes(data.documentTypes || [])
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
            extractApiError(error, 'Failed to load customer records.'),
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
  }, [
    debouncedSearch,
    kycFilter,
    statusFilter,
    assignmentFilter,
    collectorFilter,
    page,
  ])

  const openAddModal = () => {
    setActionBanner(null)
    setModalState((prev) => ({
      isOpen: true,
      mode: 'create',
      customer: null,
      openSeq: prev.openSeq + 1,
    }))
  }

  const openEditModal = (customer) => {
    setActionBanner(null)
    setModalState((prev) => ({
      isOpen: true,
      mode: 'edit',
      customer,
      openSeq: prev.openSeq + 1,
    }))
  }

  const closeModal = () => {
    setModalState((prev) => ({ ...prev, isOpen: false }))
  }

  const handleSaveCustomer = async (payload) => {
    if (modalState.mode === 'edit' && modalState.customer) {
      const response = await updateCustomer(modalState.customer.id, payload)
      setActionBanner({
        tone: 'info',
        title: 'Customer updated',
        message: response.message,
      })
    } else {
      const response = await createCustomer(payload)
      setActionBanner({
        tone: 'info',
        title: 'Customer created',
        message: response.message,
      })
      if (response?.loginCredentials) {
        setCredentialsModal({
          isOpen: true,
          customer: response.customer,
          loginCredentials: response.loginCredentials,
        })
      }
    }
    await loadCustomers()
  }

  const handleCredentialsSynced = useCallback((updatedCustomer) => {
    if (!updatedCustomer?.id) return
    setCustomers((prev) =>
      prev.map((c) => (c.id === updatedCustomer.id ? updatedCustomer : c)),
    )
    setModalState((prev) =>
      prev.customer?.id === updatedCustomer.id
        ? { ...prev, customer: updatedCustomer }
        : prev,
    )
  }, [])

  const clearFilters = () => {
    setIsLoading(true)
    setSearchInput('')
    setDebouncedSearch('')
    setKycFilter('all')
    setStatusFilter('all')
    setAssignmentFilter('all')
    setCollectorFilter('all')
    setPage(1)
  }

  const hasActiveFilters =
    Boolean(searchInput) ||
    kycFilter !== 'all' ||
    statusFilter !== 'all' ||
    assignmentFilter !== 'all' ||
    collectorFilter !== 'all'

  return (
    <AdminLayout title="Customers">
      <div className={APP_UI.pageContainer}>
        {/* Page Header */}
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Customers</h2>

          {actorPermissions.canCreate ? (
            <button
              type="button"
              onClick={openAddModal}
              className={APP_UI.btnPrimary}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Customer
            </button>
          ) : null}
        </div>

        {actionBanner ? (
          <StatusBanner
            tone={actionBanner.tone}
            title={actionBanner.title}
            message={actionBanner.message}
          />
        ) : null}

        {errorMessage ? (
          <StatusBanner
            tone="error"
            title="Customer loading error"
            message={errorMessage}
          />
        ) : null}

        {/* Search & Filters Toolbar */}
        <div className={APP_UI.filterBar}>
          <div className="relative w-full sm:min-w-[200px] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
              aria-hidden="true"
            />
            <label htmlFor="customer-search" className="sr-only">
              Search customers
            </label>
            <input
              id="customer-search"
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
            <label htmlFor="filter-kyc" className="sr-only">
              Filter by KYC status
            </label>
            <select
              id="filter-kyc"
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

            <label htmlFor="filter-status" className="sr-only">
              Filter by account status
            </label>
            <select
              id="filter-status"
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

            <label htmlFor="filter-assignment-status" className="sr-only">
              Filter by assignment status
            </label>
            <select
              id="filter-assignment-status"
              value={assignmentFilter}
              onChange={(e) => {
                const next = e.target.value
                setIsLoading(true)
                setAssignmentFilter(next)
                if (next === 'unassigned') {
                  setCollectorFilter('unassigned')
                } else if (next === 'assigned' && collectorFilter === 'unassigned') {
                  setCollectorFilter('all')
                }
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              {ASSIGNMENT_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label htmlFor="filter-collector" className="sr-only">
              Filter by assigned collector
            </label>
            <select
              id="filter-collector"
              value={collectorFilter}
              onChange={(e) => {
                const next = e.target.value
                setIsLoading(true)
                setCollectorFilter(next)
                if (next === 'unassigned') {
                  setAssignmentFilter('unassigned')
                } else if (next !== 'all') {
                  setAssignmentFilter('assigned')
                } else {
                  setAssignmentFilter('all')
                }
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Collectors</option>
              <option value="unassigned">
                Unassigned ({summary.unassignedCustomers ?? 0})
              </option>
              {collectors.map((col) => (
                <option key={col.id} value={col.id}>
                  {col.fullName} ({col.assignedCustomerCount ?? 0})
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

        {/* Customer List Card */}
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.sectionCardHeader}>
            <div className="flex flex-wrap items-center gap-1.5 py-1">
              <button
                type="button"
                onClick={() => {
                  setIsLoading(true)
                  setCollectorFilter('all')
                  setAssignmentFilter('all')
                  setPage(1)
                }}
                className={`inline-flex h-7 items-center rounded-full px-2.5 text-xs font-medium transition-colors ${
                  collectorFilter === 'all' && assignmentFilter === 'all'
                    ? 'bg-[#111111] text-white'
                    : 'border border-[#E5E7EB] bg-white text-[#4B5563] hover:border-[#111111] hover:text-[#111111]'
                }`}
              >
                All ({summary.totalCustomers ?? 0})
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsLoading(true)
                  setCollectorFilter('unassigned')
                  setAssignmentFilter('unassigned')
                  setPage(1)
                }}
                className={`inline-flex h-7 items-center rounded-full px-2.5 text-xs font-medium transition-colors ${
                  collectorFilter === 'unassigned' || assignmentFilter === 'unassigned'
                    ? 'bg-[#111111] text-white'
                    : 'border border-[#E5E7EB] bg-white text-[#4B5563] hover:border-[#111111] hover:text-[#111111]'
                }`}
              >
                Unassigned ({summary.unassignedCustomers ?? 0})
              </button>
              {collectors.map((col) => {
                const selected = String(collectorFilter) === String(col.id)
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => {
                      setIsLoading(true)
                      setCollectorFilter(String(col.id))
                      setAssignmentFilter('assigned')
                      setPage(1)
                    }}
                    className={`inline-flex h-7 items-center rounded-full px-2.5 text-xs font-medium transition-colors ${
                      selected
                        ? 'bg-[#111111] text-white'
                        : 'border border-[#E5E7EB] bg-white text-[#4B5563] hover:border-[#111111] hover:text-[#111111]'
                    }`}
                  >
                    {col.fullName} ({col.assignedCustomerCount ?? 0})
                  </button>
                )
              })}
            </div>
          </div>

          <div className={APP_UI.mobileCardList}>
            {isLoading ? (
              <AppLoadingState message="Loading customers..." />
            ) : customers.length === 0 ? (
              <AppEmptyState icon={Users} message="No customers found" />
            ) : (
              customers.map((customer) => {
                const isActive = customer.accountStatus === 'Active'
                return (
                  <div key={customer.id} className={APP_UI.mobileCardItem}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`${basePath}/customers/${customer.id}`)
                          }
                          className="break-words text-left text-sm font-semibold text-[#111111] underline-offset-2 hover:underline"
                        >
                          {customer.fullName}
                        </button>
                        <p className="mt-0.5 font-mono text-[11px] font-medium text-[#6B7280]">
                          {customer.customerCode} · {customer.mobileNumber}
                        </p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          isActive
                            ? 'bg-[#111111] text-white'
                            : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                        }`}
                      >
                        {customer.accountStatus}
                      </span>
                    </div>

                    <dl className="grid grid-cols-1 gap-2 text-xs min-[420px]:grid-cols-2">
                      <div>
                        <dt className="text-[11px] text-[#6B7280]">KYC Status</dt>
                        <dd className="mt-1">
                          <KycBadge status={customer.kycStatus} />
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[#6B7280]">
                          Assigned Collector
                        </dt>
                        <dd className="mt-0.5 text-[#111111]">
                          {customer.assignedCollectorName || 'Unassigned'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[#6B7280]">
                          Registered Date
                        </dt>
                        <dd className="mt-0.5 text-[#111111]">
                          {formatDate(customer.createdAt)}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F3F4F6] pt-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`${basePath}/customers/${customer.id}`)
                        }
                        className={APP_UI.rowBtn}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        View
                      </button>
                      {actorPermissions.canEdit ? (
                        <button
                          type="button"
                          onClick={() => openEditModal(customer)}
                          className={APP_UI.rowBtn}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </button>
                      ) : null}
                    </div>
                  </div>
                )
              })
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[960px] table-fixed border-collapse text-left">
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th className={APP_UI.tableHeadCell}>Customer ID</th>
                  <th className={APP_UI.tableHeadCell}>Customer Name</th>
                  <th className={APP_UI.tableHeadCell}>Mobile Number</th>
                  <th className={APP_UI.tableHeadCell}>KYC Status</th>
                  <th className={APP_UI.tableHeadCell}>Account Status</th>
                  <th className={APP_UI.tableHeadCell}>Assigned Collector</th>
                  <th className={APP_UI.tableHeadCell}>Registered Date</th>
                  <th className={APP_UI.tableHeadCellRight}>Actions</th>
                </tr>
              </thead>
              <tbody className={APP_UI.tableBody}>
                {isLoading ? (
                  <tr>
                    <td colSpan={8} className="p-0">
                      <AppLoadingState message="Loading customers..." />
                    </td>
                  </tr>
                ) : customers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-0">
                      <AppEmptyState icon={Users} message="No customers found" />
                    </td>
                  </tr>
                ) : (
                  customers.map((customer) => {
                    const isActive = customer.accountStatus === 'Active'

                    return (
                      <tr key={customer.id} className={APP_UI.tableBodyRow}>
                        <td className="truncate px-4 py-3 font-mono font-medium text-[#111111]">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`${basePath}/customers/${customer.id}`)
                            }
                            className="max-w-full truncate underline-offset-2 hover:underline"
                          >
                            {customer.customerCode}
                          </button>
                        </td>

                        <td className={APP_UI.tableCellStrong}>
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`${basePath}/customers/${customer.id}`)
                            }
                            className="max-w-full truncate text-left underline-offset-2 hover:underline"
                          >
                            {customer.fullName}
                          </button>
                        </td>

                        <td className={APP_UI.tableCell}>
                          {customer.mobileNumber}
                        </td>

                        <td className="px-4 py-3">
                          <KycBadge status={customer.kycStatus} />
                        </td>

                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex max-w-full truncate items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                              isActive
                                ? 'bg-[#111111] text-white'
                                : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                            }`}
                          >
                            {customer.accountStatus}
                          </span>
                        </td>

                        <td className={APP_UI.tableCell}>
                          {customer.assignedCollectorName || (
                            <span className="text-[#9CA3AF]">Unassigned</span>
                          )}
                        </td>

                        <td className={APP_UI.tableCell}>
                          {formatDate(customer.createdAt)}
                        </td>

                        <td className={APP_UI.tableCellActions}>
                          <div className={APP_UI.tableActionsWrap}>
                            <button
                              type="button"
                              onClick={() =>
                                navigate(`${basePath}/customers/${customer.id}`)
                              }
                              className={APP_UI.rowBtn}
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              View
                            </button>

                            {actorPermissions.canEdit ? (
                              <button
                                type="button"
                                onClick={() => openEditModal(customer)}
                                className={APP_UI.rowBtn}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                Edit
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {pagination.total > 0 ? (
            <div className={APP_UI.paginationBar}>
              <span>
                Showing {(pagination.page - 1) * pagination.limit + 1}&ndash;
                {Math.min(pagination.page * pagination.limit, pagination.total)}{' '}
                of {pagination.total}
              </span>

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
                <span className="font-medium text-[#111111]">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages || isLoading}
                  onClick={() => setPage((p) => p + 1)}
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

      <CustomerFormModal
        key={`${modalState.mode}-${modalState.customer?.id || 'new'}-${modalState.openSeq}`}
        isOpen={modalState.isOpen}
        mode={modalState.mode}
        initialCustomer={modalState.customer}
        documentTypes={documentTypes}
        collectors={collectors}
        canAssignCollector={actorPermissions.canAssignCollector}
        actorPermissions={actorPermissions}
        onClose={closeModal}
        onSave={handleSaveCustomer}
        onKycUpdated={() => loadCustomers()}
        onCredentialsUpdated={handleCredentialsSynced}
      />

      <CustomerCredentialsModal
        isOpen={credentialsModal.isOpen}
        customer={credentialsModal.customer}
        loginCredentials={credentialsModal.loginCredentials}
        onClose={() =>
          setCredentialsModal({
            isOpen: false,
            customer: null,
            loginCredentials: null,
          })
        }
      />
    </AdminLayout>
  )
}
