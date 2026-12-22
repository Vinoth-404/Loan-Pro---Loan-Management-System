import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  UserCog,
  X,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import StaffDetailModal from '../components/staff/StaffDetailModal'
import StaffFormModal from '../components/staff/StaffFormModal'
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
  createStaff,
  listStaff,
  updateStaff,
  updateStaffStatus,
} from '../services/staffService'

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'Active', label: 'Active' },
  { value: 'Inactive', label: 'Inactive' },
]

const TABLE_COLUMN_COUNT = 7
const TABLE_COL_WIDTH = `${100 / TABLE_COLUMN_COUNT}%`

export default function StaffManagementPage() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()

  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)

  const [staffRows, setStaffRows] = useState([])
  const [roles, setRoles] = useState([])
  const [assignableRoles, setAssignableRoles] = useState([])
  const [permissions, setPermissions] = useState({
    canView: true,
    canCreate: false,
    canEdit: false,
    canToggleStatus: false,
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

  const [formModal, setFormModal] = useState({
    isOpen: false,
    mode: 'create',
    staff: null,
    seq: 0,
  })
  const [detailModal, setDetailModal] = useState({
    isOpen: false,
    staffId: null,
    seq: 0,
  })

  const isCustomer = user?.role === 'Customer'

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const loadStaff = useCallback(
    async (signal) => {
      if (isCustomer) return
      try {
        const data = await listStaff(
          {
            search: debouncedSearch,
            role: roleFilter,
            status: statusFilter,
            page,
            limit: 15,
          },
          signal,
        )
        setStaffRows(data.items || [])
        setRoles(data.roles || [])
        setAssignableRoles(data.assignableRoles || [])
        if (data.permissions) {
          setPermissions(data.permissions)
        }
        setPagination(
          data.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 },
        )
        setErrorMessage('')
      } catch (error) {
        if (error.name !== 'CanceledError' && error.name !== 'AbortError') {
          setErrorMessage(
            extractApiError(error, 'Failed to load staff records.'),
          )
        }
      } finally {
        setIsLoading(false)
      }
    },
    [debouncedSearch, roleFilter, statusFilter, page, isCustomer],
  )

  useEffect(() => {
    if (isCustomer) {
      return undefined
    }

    let active = true
    const controller = new AbortController()

    listStaff(
      {
        search: debouncedSearch,
        role: roleFilter,
        status: statusFilter,
        page,
        limit: 15,
      },
      controller.signal,
    )
      .then((data) => {
        if (!active) return
        setStaffRows(data.items || [])
        setRoles(data.roles || [])
        setAssignableRoles(data.assignableRoles || [])
        if (data.permissions) {
          setPermissions(data.permissions)
        }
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
            extractApiError(error, 'Failed to load staff records.'),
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
  }, [debouncedSearch, roleFilter, statusFilter, page, isCustomer])

  const handleStaffSynced = useCallback((updatedStaff) => {
    if (!updatedStaff?.id) return
    setStaffRows((prev) =>
      prev.map((row) => (row.id === updatedStaff.id ? updatedStaff : row)),
    )
    setFormModal((prev) =>
      prev.staff?.id === updatedStaff.id
        ? { ...prev, staff: updatedStaff }
        : prev,
    )
  }, [])

  if (isCustomer) {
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
            Your account ({user.role}) does not have permission to access Staff
            Management.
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

  const openAddModal = () => {
    setActionBanner(null)
    setFormModal((prev) => ({
      isOpen: true,
      mode: 'create',
      staff: null,
      seq: prev.seq + 1,
    }))
  }

  const openEditModal = (staff) => {
    setActionBanner(null)
    setDetailModal((prev) => ({ ...prev, isOpen: false }))
    setFormModal((prev) => ({
      isOpen: true,
      mode: 'edit',
      staff,
      seq: prev.seq + 1,
    }))
  }

  const openViewModal = (staff) => {
    setActionBanner(null)
    setDetailModal((prev) => ({
      isOpen: true,
      staffId: staff.id,
      seq: prev.seq + 1,
    }))
  }

  const handleSaveStaff = async (payload) => {
    if (formModal.mode === 'edit' && formModal.staff) {
      const response = await updateStaff(formModal.staff.id, payload)
      setActionBanner({
        tone: 'info',
        title: 'Staff updated',
        message: response.message,
      })
    } else {
      const response = await createStaff(payload)
      setActionBanner({
        tone: 'info',
        title: 'Staff created',
        message: response.message,
      })
    }
    await loadStaff()
  }

  const handleToggleStatus = async (staff, nextStatus) => {
    const response = await updateStaffStatus(staff.id, nextStatus)
    setActionBanner({
      tone: 'info',
      title: `Staff ${nextStatus === 'Active' ? 'activated' : 'deactivated'}`,
      message: response.message,
    })
    await loadStaff()
    return response.staff
  }

  const clearFilters = () => {
    setIsLoading(true)
    setSearchInput('')
    setDebouncedSearch('')
    setRoleFilter('all')
    setStatusFilter('all')
    setPage(1)
  }

  const hasActiveFilters =
    Boolean(searchInput) || roleFilter !== 'all' || statusFilter !== 'all'

  return (
    <AdminLayout title="Staff Management">
      <div className={APP_UI.pageContainer}>
        {permissions.canCreate ? (
          <div className="flex min-h-10 flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={openAddModal}
              className={APP_UI.btnPrimary}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Staff</span>
            </button>
          </div>
        ) : null}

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
            title="Staff loading error"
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
            <label htmlFor="staff-search" className="sr-only">
              Search staff
            </label>
            <input
              id="staff-search"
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
            <label htmlFor="staff-role-filter" className="sr-only">
              Filter by role
            </label>
            <select
              id="staff-role-filter"
              value={roleFilter}
              onChange={(e) => {
                setIsLoading(true)
                setRoleFilter(e.target.value)
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Roles</option>
              {roles.map((r) => (
                <option key={r.roleName} value={r.roleName}>
                  {r.roleName}
                </option>
              ))}
            </select>

            <label htmlFor="staff-status-filter" className="sr-only">
              Filter by status
            </label>
            <select
              id="staff-status-filter"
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

        {/* Staff Table */}
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.mobileCardList}>
            {isLoading ? (
              <AppLoadingState message="Loading staff records..." />
            ) : errorMessage && staffRows.length === 0 ? (
              <AppErrorState
                message={errorMessage}
                onRetry={() => {
                  setIsLoading(true)
                  loadStaff()
                }}
              />
            ) : staffRows.length === 0 ? (
              <AppEmptyState icon={UserCog} message="No staff members found" />
            ) : (
              staffRows.map((staff) => {
                const isActive = staff.status === 'Active'
                return (
                  <div key={staff.id} className={APP_UI.mobileCardItem}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-[#111111]">
                          {staff.fullName}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] font-medium text-[#6B7280]">
                          {staff.staffCode} · {staff.mobileNumber}
                        </p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          isActive
                            ? 'bg-[#111111] text-white'
                            : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
                        }`}
                      >
                        {staff.status}
                      </span>
                    </div>

                    <dl className="grid grid-cols-1 gap-2 text-xs min-[420px]:grid-cols-2">
                      <div>
                        <dt className="text-[11px] text-[#6B7280]">Role</dt>
                        <dd className="mt-0.5 font-medium text-[#111111]">
                          {staff.role}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[#6B7280]">Email</dt>
                        <dd className="mt-0.5 break-all text-[#111111]">
                          {staff.email || '—'}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F3F4F6] pt-2.5">
                      <button
                        type="button"
                        onClick={() => openViewModal(staff)}
                        className={APP_UI.rowBtn}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        View
                      </button>
                      {permissions.canEdit && !staff.isPermanentAdmin ? (
                        <button
                          type="button"
                          onClick={() => openEditModal(staff)}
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
            <table className="w-full min-w-[910px] table-fixed border-collapse text-center">
              <colgroup>
                {Array.from({ length: TABLE_COLUMN_COUNT }, (_, idx) => (
                  <col key={idx} style={{ width: TABLE_COL_WIDTH }} />
                ))}
              </colgroup>
              <thead>
                <tr className={APP_UI.tableHeadRow}>
                  <th className={APP_UI.tableHeadCellCenter}>Staff ID</th>
                  <th className={APP_UI.tableHeadCellCenter}>Staff Name</th>
                  <th className={APP_UI.tableHeadCellCenter}>Mobile Number</th>
                  <th className={APP_UI.tableHeadCellCenter}>Email</th>
                  <th className={APP_UI.tableHeadCellCenter}>Role</th>
                  <th className={APP_UI.tableHeadCellCenter}>Status</th>
                  <th className={APP_UI.tableHeadCellCenter}>Actions</th>
                </tr>
              </thead>
              <tbody className={APP_UI.tableBody}>
                {isLoading ? (
                  <tr>
                    <td colSpan={TABLE_COLUMN_COUNT} className="p-0">
                      <AppLoadingState message="Loading staff records..." />
                    </td>
                  </tr>
                ) : errorMessage && staffRows.length === 0 ? (
                  <tr>
                    <td colSpan={TABLE_COLUMN_COUNT} className="p-0">
                      <AppErrorState
                        message={errorMessage}
                        onRetry={() => {
                          setIsLoading(true)
                          loadStaff()
                        }}
                      />
                    </td>
                  </tr>
                ) : staffRows.length === 0 ? (
                  <tr>
                    <td colSpan={TABLE_COLUMN_COUNT} className="p-0">
                      <AppEmptyState
                        icon={UserCog}
                        message="No staff members found"
                      />
                    </td>
                  </tr>
                ) : (
                  staffRows.map((staff) => {
                    const isActive = staff.status === 'Active'
                    return (
                      <tr key={staff.id} className={APP_UI.tableBodyRow}>
                        <td className="truncate px-4 py-3 text-center font-mono font-medium text-[#111111]">
                          {staff.staffCode}
                        </td>
                        <td className="truncate px-4 py-3 text-center font-medium text-[#111111]">
                          {staff.fullName}
                        </td>
                        <td className="truncate px-4 py-3 text-center tabular-nums text-[#4B5563]">
                          {staff.mobileNumber}
                        </td>
                        <td className="truncate px-4 py-3 text-center text-[#4B5563]">
                          {staff.email || '—'}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className="inline-flex max-w-full truncate items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
                            {staff.role}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                              isActive
                                ? 'bg-[#111111] text-white'
                                : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
                            }`}
                          >
                            {staff.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openViewModal(staff)}
                              className={APP_UI.rowBtn}
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              View
                            </button>
                            {permissions.canEdit && !staff.isPermanentAdmin ? (
                              <button
                                type="button"
                                onClick={() => openEditModal(staff)}
                                className={APP_UI.rowBtn}
                              >
                                <Pencil
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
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
                staff members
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

      {formModal.isOpen ? (
        <StaffFormModal
          key={`${formModal.mode}-${formModal.seq}`}
          isOpen
          mode={formModal.mode}
          initialStaff={formModal.staff}
          assignableRoles={assignableRoles}
          onClose={() => setFormModal((prev) => ({ ...prev, isOpen: false }))}
          onSave={handleSaveStaff}
          onStaffUpdated={handleStaffSynced}
        />
      ) : null}

      {detailModal.isOpen ? (
        <StaffDetailModal
          key={`detail-${detailModal.seq}`}
          isOpen
          staffId={detailModal.staffId}
          currentUserId={user?.id}
          onClose={() => setDetailModal((prev) => ({ ...prev, isOpen: false }))}
          onEdit={openEditModal}
          onToggleStatus={handleToggleStatus}
          onStaffUpdated={handleStaffSynced}
        />
      ) : null}
    </AdminLayout>
  )
}
