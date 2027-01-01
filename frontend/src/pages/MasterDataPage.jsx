import { useCallback, useEffect, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Database,
  Loader2,
  Pencil,
  Plus,
  Power,
  Search,
  Shield,
  X,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import MasterDataFormModal from '../components/master-data/MasterDataFormModal'
import RolesPermissionsPanel from '../components/master-data/RolesPermissionsPanel'
import { AppEmptyState, AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { extractApiError } from '../services/api'
import {
  createMasterRecord,
  getMasterCategories,
  listMasterRecords,
  toggleMasterRecordStatus,
  updateMasterRecord,
} from '../services/masterDataService'
import { formatLoanDateTime as formatTimestamp } from '../utils/loanFormat'

const DEFAULT_CATEGORIES = [
  { key: 'loan-types', label: 'Loan Types', singularLabel: 'Loan Type' },
  {
    key: 'interest-types',
    label: 'Interest Types',
    singularLabel: 'Interest Type',
  },
  {
    key: 'repayment-frequencies',
    label: 'Repayment Frequencies',
    singularLabel: 'Repayment Frequency',
  },
  {
    key: 'payment-methods',
    label: 'Payment Methods',
    singularLabel: 'Payment Method',
  },
  {
    key: 'document-types',
    label: 'Document Types',
    singularLabel: 'Document Type',
  },
  {
    key: 'expense-categories',
    label: 'Expense Categories',
    singularLabel: 'Expense Category',
  },
]

const ROLES_PERMISSIONS_TAB = {
  key: 'roles-permissions',
  label: 'Roles & Permissions',
}

export default function MasterDataPage() {
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES)
  const [activeCategoryKey, setActiveCategoryKey] = useState('loan-types')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)

  const [records, setRecords] = useState([])
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 1,
  })
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [togglingId, setTogglingId] = useState(null)

  // Modal state
  const [modalState, setModalState] = useState({
    isOpen: false,
    mode: 'create',
    record: null,
    openSeq: 0,
  })

  const isRolesTab = activeCategoryKey === ROLES_PERMISSIONS_TAB.key

  const activeCategory = isRolesTab
    ? ROLES_PERMISSIONS_TAB
    : categories.find((cat) => cat.key === activeCategoryKey) ||
      DEFAULT_CATEGORIES[0]

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const loadCategoriesSummary = useCallback(async (signal, options = {}) => {
    try {
      const list = await getMasterCategories(signal, options)
      setCategories(list)
    } catch {
      // Keep fallback labels if summary refresh fails silently
    }
  }, [])

  const loadRecords = useCallback(
    async (signal, options = {}, paramOverrides = {}) => {
      try {
        const data = await listMasterRecords(
          activeCategoryKey,
          {
            search:
              paramOverrides.search !== undefined
                ? paramOverrides.search
                : debouncedSearch,
            status:
              paramOverrides.status !== undefined
                ? paramOverrides.status
                : statusFilter,
            page:
              paramOverrides.page !== undefined ? paramOverrides.page : page,
            limit: 25,
          },
          signal,
          options
        )
        setRecords(data.items || [])
        setPagination(
          data.pagination || { page: 1, limit: 25, total: 0, totalPages: 1 }
        )
        setErrorMessage('')
      } catch (error) {
        if (error.name !== 'CanceledError' && error.name !== 'AbortError') {
          setErrorMessage(
            extractApiError(error, 'Failed to load master data records.')
          )
        }
      } finally {
        setIsLoading(false)
      }
    },
    [activeCategoryKey, debouncedSearch, statusFilter, page]
  )

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    getMasterCategories(controller.signal)
      .then((list) => {
        if (active) setCategories(list)
      })
      .catch(() => {
        // Keep fallback labels if initial summary fails
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [])

  useEffect(() => {
    if (activeCategoryKey === ROLES_PERMISSIONS_TAB.key) {
      return undefined
    }

    let active = true
    const controller = new AbortController()

    listMasterRecords(
      activeCategoryKey,
      {
        search: debouncedSearch,
        status: statusFilter,
        page,
        limit: 25,
      },
      controller.signal
    )
      .then((data) => {
        if (!active) return
        setRecords(data.items || [])
        setPagination(
          data.pagination || { page: 1, limit: 25, total: 0, totalPages: 1 }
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
            extractApiError(error, 'Failed to load master data records.')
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
  }, [activeCategoryKey, debouncedSearch, statusFilter, page])

  const handleCategoryChange = (nextKey) => {
    setIsLoading(nextKey !== ROLES_PERMISSIONS_TAB.key)
    setActiveCategoryKey(nextKey)
    setPage(1)
    setSearchInput('')
    setDebouncedSearch('')
    setStatusFilter('all')
    setErrorMessage('')
  }

  const openAddModal = () => {
    setModalState((prev) => ({
      isOpen: true,
      mode: 'create',
      record: null,
      openSeq: prev.openSeq + 1,
    }))
  }

  const openEditModal = (record) => {
    setModalState((prev) => ({
      isOpen: true,
      mode: 'edit',
      record,
      openSeq: prev.openSeq + 1,
    }))
  }

  const closeModal = () => {
    setModalState((prev) => ({ ...prev, isOpen: false }))
  }

  const handleSaveModal = async (payload) => {
    if (modalState.mode === 'edit' && modalState.record) {
      await updateMasterRecord(activeCategoryKey, modalState.record.id, payload)
      await Promise.all([
        loadRecords(undefined, { forceRefresh: true }),
        loadCategoriesSummary(undefined, { forceRefresh: true }),
      ])
      return
    }

    await createMasterRecord(activeCategoryKey, payload)
    const nextStatus = statusFilter === 'inactive' ? 'all' : statusFilter
    if (searchInput) setSearchInput('')
    if (debouncedSearch) setDebouncedSearch('')
    if (statusFilter === 'inactive') setStatusFilter('all')
    if (page !== 1) setPage(1)

    await Promise.all([
      loadRecords(
        undefined,
        { forceRefresh: true },
        { search: '', status: nextStatus, page: 1 }
      ),
      loadCategoriesSummary(undefined, { forceRefresh: true }),
    ])
  }

  const handleToggleStatus = async (record) => {
    if (togglingId) return
    setTogglingId(record.id)
    setErrorMessage('')
    try {
      await toggleMasterRecordStatus(
        activeCategoryKey,
        record.id,
        !record.isActive
      )
      await Promise.all([
        loadRecords(undefined, { forceRefresh: true }),
        loadCategoriesSummary(undefined, { forceRefresh: true }),
      ])
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Unable to update record status.')
      )
    } finally {
      setTogglingId(null)
    }
  }

  const showCategoryExtraCol =
    activeCategoryKey === 'loan-types' ||
    activeCategoryKey === 'repayment-frequencies' ||
    activeCategoryKey === 'document-types'

  return (
    <AdminLayout title="Master Data">
      <div className={APP_UI.pageContainer}>
        {/* Page Header + Add Button */}
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>{activeCategory.label}</h2>

          {!isRolesTab ? (
            <button
              type="button"
              onClick={openAddModal}
              className={APP_UI.btnPrimary}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add {activeCategory.singularLabel}
            </button>
          ) : null}
        </div>

        {/* Category Tabs */}
        <nav aria-label="Master data categories" className="overflow-x-auto">
          <div className="flex min-w-max gap-2">
            {categories.map((cat) => {
              const isSelected = cat.key === activeCategoryKey
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => handleCategoryChange(cat.key)}
                  aria-current={isSelected ? 'page' : undefined}
                  className={
                    isSelected ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive
                  }
                >
                  <span>{cat.label}</span>
                  {typeof cat.totalCount === 'number' ? (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        isSelected
                          ? 'bg-white/20 text-white'
                          : 'bg-[#F3F4F6] text-[#111111]'
                      }`}
                    >
                      {cat.totalCount}
                    </span>
                  ) : null}
                </button>
              )
            })}

            <button
              type="button"
              onClick={() => handleCategoryChange(ROLES_PERMISSIONS_TAB.key)}
              aria-current={isRolesTab ? 'page' : undefined}
              className={
                isRolesTab ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive
              }
            >
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{ROLES_PERMISSIONS_TAB.label}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  isRolesTab
                    ? 'bg-white/20 text-white'
                    : 'bg-[#F3F4F6] text-[#111111]'
                }`}
              >
                4
              </span>
            </button>
          </div>
        </nav>

        {isRolesTab ? (
          <RolesPermissionsPanel />
        ) : (
          <>
            {errorMessage ? (
              <StatusBanner
                tone="error"
                title="Master data error"
                message={errorMessage}
              />
            ) : null}

            {/* Search & Filter Toolbar */}
            <div className={APP_UI.filterBar}>
              <div className="relative w-full sm:min-w-[200px] sm:flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
                  aria-hidden="true"
                />
                <label htmlFor="master-data-search" className="sr-only">
                  Search {activeCategory.label}
                </label>
                <input
                  id="master-data-search"
                  type="search"
                  placeholder="Search..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className={APP_UI.filterSearch}
                />
                {searchInput ? (
                  <button
                    type="button"
                    onClick={() => setSearchInput('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#6B7280] hover:text-[#111111]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <div className={APP_UI.filterGroup}>
                <span className="text-xs font-medium text-[#6B7280]">Status:</span>
                <div
                  role="group"
                  aria-label="Filter by status"
                  className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white p-1"
                >
                  {[
                    { key: 'all', label: 'All' },
                    { key: 'active', label: 'Active' },
                    { key: 'inactive', label: 'Inactive' },
                  ].map((opt) => {
                    const active = statusFilter === opt.key
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setStatusFilter(opt.key)
                          setPage(1)
                        }}
                        aria-pressed={active}
                        className={`inline-flex h-8 items-center rounded-md px-3 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-[#111111] text-white'
                            : 'text-[#4B5563] hover:text-[#111111]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Table Card */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.mobileCardList}>
                {isLoading ? (
                  <AppLoadingState
                    message={`Loading ${activeCategory.label.toLowerCase()}...`}
                  />
                ) : records.length === 0 ? (
                  <AppEmptyState
                    icon={Database}
                    message={`No ${activeCategory.label.toLowerCase()} found`}
                    action={
                      !debouncedSearch && statusFilter === 'all' ? (
                        <button
                          type="button"
                          onClick={openAddModal}
                          className={`mt-4 ${APP_UI.btnOutlineDark}`}
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          Add {activeCategory.singularLabel}
                        </button>
                      ) : null
                    }
                  />
                ) : (
                  records.map((item) => {
                    const isToggling = togglingId === item.id
                    return (
                      <div key={item.id} className={APP_UI.mobileCardItem}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="break-words text-sm font-semibold text-[#111111]">
                              {item.name}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
                              {item.code}
                            </p>
                          </div>
                          <span
                            className={`inline-flex shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                              item.isActive
                                ? 'border-[#111111] bg-[#111111] text-white'
                                : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                            }`}
                          >
                            {item.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </div>

                        <dl className="grid grid-cols-1 gap-2 text-xs min-[420px]:grid-cols-2">
                          {showCategoryExtraCol ? (
                            <div>
                              <dt className="text-[11px] text-[#6B7280]">
                                {activeCategoryKey === 'loan-types'
                                  ? 'Default Terms'
                                  : activeCategoryKey ===
                                      'repayment-frequencies'
                                    ? 'Interval'
                                    : 'KYC Rule'}
                              </dt>
                              <dd className="mt-0.5 text-[#111111]">
                                {activeCategoryKey === 'loan-types'
                                  ? `${item.defaultInterestTypeName || 'No default interest'} · ${item.defaultRepaymentFrequencyName || 'No default frequency'}`
                                  : activeCategoryKey ===
                                      'repayment-frequencies'
                                    ? item.intervalDays
                                      ? `${item.intervalDays} ${item.intervalDays === 1 ? 'day' : 'days'}`
                                      : '—'
                                    : item.isMandatory
                                      ? 'Mandatory'
                                      : 'Optional'}
                              </dd>
                            </div>
                          ) : null}
                          <div>
                            <dt className="text-[11px] text-[#6B7280]">
                              Updated
                            </dt>
                            <dd className="mt-0.5 text-[#111111]">
                              {formatTimestamp(item.updatedAt)}
                              {item.updatedBy?.username
                                ? ` (@${item.updatedBy.username})`
                                : ''}
                            </dd>
                          </div>
                        </dl>

                        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F3F4F6] pt-2.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            disabled={isToggling}
                            className={APP_UI.rowBtn}
                          >
                            <Pencil
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(item)}
                            disabled={isToggling}
                            className={APP_UI.rowBtn}
                          >
                            {isToggling ? (
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Power
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            )}
                            {item.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <table className={APP_UI.table}>
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th scope="col" className={APP_UI.tableHeadCell}>
                        Name &amp; Code
                      </th>
                      {showCategoryExtraCol ? (
                        <th scope="col" className={APP_UI.tableHeadCell}>
                          {activeCategoryKey === 'loan-types'
                            ? 'Default Terms'
                            : activeCategoryKey === 'repayment-frequencies'
                              ? 'Interval'
                              : 'KYC Rule'}
                        </th>
                      ) : null}
                      <th scope="col" className={APP_UI.tableHeadCell}>
                        Status
                      </th>
                      <th scope="col" className={APP_UI.tableHeadCell}>
                        Updated
                      </th>
                      <th scope="col" className={APP_UI.tableHeadCellRight}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {isLoading ? (
                      <tr>
                        <td
                          colSpan={showCategoryExtraCol ? 5 : 4}
                          className="p-0"
                        >
                          <AppLoadingState
                            message={`Loading ${activeCategory.label.toLowerCase()}...`}
                          />
                        </td>
                      </tr>
                    ) : records.length === 0 ? (
                      <tr>
                        <td
                          colSpan={showCategoryExtraCol ? 5 : 4}
                          className="p-0"
                        >
                          <AppEmptyState
                            icon={Database}
                            message={`No ${activeCategory.label.toLowerCase()} found`}
                            action={
                              !debouncedSearch && statusFilter === 'all' ? (
                                <button
                                  type="button"
                                  onClick={openAddModal}
                                  className={`mt-4 ${APP_UI.btnOutlineDark}`}
                                >
                                  <Plus
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                  Add {activeCategory.singularLabel}
                                </button>
                              ) : null
                            }
                          />
                        </td>
                      </tr>
                    ) : (
                      records.map((item) => {
                        const isToggling = togglingId === item.id
                        return (
                          <tr key={item.id} className={APP_UI.tableBodyRow}>
                            <td className="px-4 py-3">
                              <div className="truncate text-xs font-semibold text-[#111111]">
                                {item.name}
                              </div>
                              <div className="mt-0.5 truncate font-mono text-[11px] text-[#6B7280]">
                                {item.code}
                              </div>
                            </td>

                            {showCategoryExtraCol ? (
                              <td className={APP_UI.tableCellWrap}>
                                {activeCategoryKey === 'loan-types' ? (
                                  <div className="flex flex-col gap-0.5">
                                    <span className="truncate">
                                      {item.defaultInterestTypeName ||
                                        'No default interest'}
                                    </span>
                                    <span className="truncate text-[11px] text-[#6B7280]">
                                      {item.defaultRepaymentFrequencyName ||
                                        'No default frequency'}
                                    </span>
                                  </div>
                                ) : activeCategoryKey ===
                                  'repayment-frequencies' ? (
                                  item.intervalDays ? (
                                    `${item.intervalDays} ${item.intervalDays === 1 ? 'day' : 'days'}`
                                  ) : (
                                    '—'
                                  )
                                ) : item.isMandatory ? (
                                  'Mandatory'
                                ) : (
                                  'Optional'
                                )}
                              </td>
                            ) : null}

                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex max-w-full truncate rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                  item.isActive
                                    ? 'border-[#111111] bg-[#111111] text-white'
                                    : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                                }`}
                              >
                                {item.isActive ? 'Active' : 'Inactive'}
                              </span>
                            </td>

                            <td className="px-4 py-3 text-xs text-[#6B7280]">
                              <div className="truncate">
                                {formatTimestamp(item.updatedAt)}
                              </div>
                              {item.updatedBy?.username ? (
                                <div className="truncate text-[11px]">
                                  by @{item.updatedBy.username}
                                </div>
                              ) : null}
                            </td>

                            <td className={APP_UI.tableCellActions}>
                              <div className={APP_UI.tableActionsWrap}>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(item)}
                                  disabled={isToggling}
                                  className={APP_UI.rowBtn}
                                >
                                  <Pencil
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Edit
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleToggleStatus(item)}
                                  disabled={isToggling}
                                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#111111] bg-white px-2.5 text-xs font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF]"
                                >
                                  {isToggling ? (
                                    <Loader2
                                      className="h-3.5 w-3.5 animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Power
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  )}
                                  {item.isActive ? 'Deactivate' : 'Activate'}
                                </button>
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
          </>
        )}
      </div>

      {!isRolesTab ? (
        <MasterDataFormModal
          key={`${modalState.mode}-${modalState.record?.id || 'new'}-${modalState.openSeq}`}
          isOpen={modalState.isOpen}
          mode={modalState.mode}
          category={activeCategory}
          initialRecord={modalState.record}
          onClose={closeModal}
          onSave={handleSaveModal}
        />
      ) : null}
    </AdminLayout>
  )
}
