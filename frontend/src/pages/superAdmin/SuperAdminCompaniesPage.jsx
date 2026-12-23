import { useCallback, useEffect, useState } from 'react'
import {
  Building2,
  Eye,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react'
import CompanyConfirmModal from '../../components/superAdmin/CompanyConfirmModal'
import CompanyDeletionModal from '../../components/superAdmin/CompanyDeletionModal'
import CompanyDetailsModal from '../../components/superAdmin/CompanyDetailsModal'
import CompanyStatusBadge from '../../components/superAdmin/CompanyStatusBadge'
import SuperAdminLayout from '../../components/superAdmin/SuperAdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../../components/ui/DataStates'
import StatusBanner from '../../components/ui/StatusBanner'
import { APP_UI } from '../../components/ui/layoutTokens'
import { extractSuperAdminApiError } from '../../services/superAdminApi'
import {
  fetchSuperAdminCompanyDetail,
  listSuperAdminCompanies,
  updateSuperAdminCompanyStatus,
} from '../../services/superAdminService'

function formatDate(value) {
  if (!value) return '-'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export default function SuperAdminCompaniesPage() {
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)

  const [companies, setCompanies] = useState([])
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [bannerMessage, setBannerMessage] = useState('')

  // Detail modal state
  const [detailCompanyId, setDetailCompanyId] = useState(null)
  const [detailState, setDetailState] = useState({
    loading: false,
    error: '',
    company: null,
    auditLogs: [],
  })

  // Confirmation modal state
  const [confirmState, setConfirmState] = useState(null)
  const [deletionCompany, setDeletionCompany] = useState(null)

  const loadCompanies = useCallback(
    async (signal) => {
      setLoading(true)
      setError('')
      try {
        const res = await listSuperAdminCompanies(
          { search, status: statusFilter, page, limit: 15 },
          signal
        )
        setCompanies(res.items || [])
        setPagination(
          res.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 }
        )
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
        setError(
          extractSuperAdminApiError(err, 'Unable to load registered companies.')
        )
      } finally {
        setLoading(false)
      }
    },
    [search, statusFilter, page]
  )

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadCompanies(controller.signal))
    return () => controller.abort()
  }, [loadCompanies])

  const openDetails = async (companyId) => {
    setDetailCompanyId(companyId)
    setDetailState({ loading: true, error: '', company: null, auditLogs: [] })
    try {
      const res = await fetchSuperAdminCompanyDetail(companyId)
      setDetailState({
        loading: false,
        error: '',
        company: res.company,
        auditLogs: res.auditLogs || [],
      })
    } catch (err) {
      setDetailState({
        loading: false,
        error: extractSuperAdminApiError(
          err,
          'Unable to load company details.'
        ),
        company: null,
        auditLogs: [],
      })
    }
  }

  const handleConfirmAction = async (reason) => {
    if (!confirmState) return
    const res = await updateSuperAdminCompanyStatus(confirmState.company.id, {
      status: confirmState.nextStatus,
      reason,
    })
    setBannerMessage(res.message || 'Company status updated.')
    await loadCompanies()
  }

  const handleSearchSubmit = (event) => {
    event.preventDefault()
    setPage(1)
    setSearch(searchInput.trim())
  }

  const handleResetFilters = () => {
    setSearchInput('')
    setSearch('')
    setStatusFilter('all')
    setPage(1)
  }

  return (
    <SuperAdminLayout title="Companies">
      <div className={APP_UI.pageContainer}>
        <div className="flex min-h-10 flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => loadCompanies()}
            disabled={loading}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        {bannerMessage ? (
          <StatusBanner
            tone="info"
            title="Success"
            message={bannerMessage}
          />
        ) : null}

        <section className={APP_UI.sectionCard}>
          <div className="border-b border-[#E5E7EB] p-4">
            <form onSubmit={handleSearchSubmit} className={APP_UI.filterBar}>
              <div className="relative w-full sm:min-w-[220px] sm:flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search company, Admin name, or mobile..."
                  className={APP_UI.filterSearch}
                />
              </div>

              <div className={APP_UI.filterGroup}>
                <select
                  aria-label="Filter by company status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value)
                    setPage(1)
                  }}
                  className={APP_UI.filterSelectAuto}
                >
                  <option value="all">All Statuses</option>
                  <option value="Active">Active</option>
                  <option value="Suspended">Suspended</option>
                  <option value="Closure Requested">Closure Requested</option>
                  <option value="Closed">Closed</option>
                  <option value="Permanently Deleted">Permanently Deleted</option>
                </select>

                <button type="submit" className={APP_UI.btnPrimary}>
                  Search
                </button>

                {search || statusFilter !== 'all' ? (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className={APP_UI.filterReset}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset
                  </button>
                ) : null}
              </div>
            </form>
          </div>

          {loading && companies.length === 0 ? (
            <AppLoadingState message="Loading companies..." />
          ) : error && companies.length === 0 ? (
            <AppErrorState message={error} onRetry={() => loadCompanies()} />
          ) : companies.length === 0 ? (
            <AppEmptyState
              icon={Building2}
              message="No companies match the current filters."
            />
          ) : (
            <>
              <div className={APP_UI.mobileCardList}>
                {companies.map((company) => {
                  const effectiveStatus =
                    company.effectiveStatus || company.status
                  const isStatusToggleable =
                    company.status === 'Active' || company.status === 'Suspended'
                  const isSuspended = company.status === 'Suspended'
                  const isClosed = company.status === 'Closed'
                  return (
                    <div key={company.id} className={APP_UI.mobileCardItem}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold text-[#111111]">
                            {company.companyName}
                          </p>
                          <p className="mt-0.5 text-xs text-[#6B7280]">
                            Admin: {company.primaryAdmin?.fullName || '-'}
                          </p>
                        </div>
                        <CompanyStatusBadge status={effectiveStatus} />
                      </div>

                      <dl className="grid grid-cols-1 gap-2 text-xs min-[420px]:grid-cols-2">
                        <div>
                          <dt className="text-[11px] text-[#6B7280]">Mobile</dt>
                          <dd className="mt-0.5 font-mono text-[#111111]">
                            {company.primaryAdmin?.mobileNumber ||
                              company.mobileNumber ||
                              '-'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#6B7280]">
                            Registered On
                          </dt>
                          <dd className="mt-0.5 text-[#111111]">
                            {formatDate(company.createdAt)}
                          </dd>
                        </div>
                      </dl>

                      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F3F4F6] pt-2.5">
                        <button
                          type="button"
                          onClick={() => openDetails(company.id)}
                          className={APP_UI.rowBtn}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          View
                        </button>
                        {isStatusToggleable ? (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                kind: 'status',
                                company,
                                nextStatus: isSuspended ? 'Active' : 'Suspended',
                              })
                            }
                            className={APP_UI.rowBtn}
                          >
                            <Power className="h-3.5 w-3.5" aria-hidden="true" />
                            {isSuspended ? 'Activate' : 'Deactivate'}
                          </button>
                        ) : null}
                        {isClosed ? (
                          <button
                            type="button"
                            onClick={() => setDeletionCompany(company)}
                            className={APP_UI.rowBtn}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Data & Deletion
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <table className={APP_UI.table}>
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>Company</th>
                      <th className={APP_UI.tableHeadCell}>Registered Admin</th>
                      <th className={APP_UI.tableHeadCell}>Mobile</th>
                      <th className={APP_UI.tableHeadCell}>Registered On</th>
                      <th className={APP_UI.tableHeadCell}>Status</th>
                      <th className={APP_UI.tableHeadCellRight}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {companies.map((company) => {
                      const effectiveStatus =
                        company.effectiveStatus || company.status
                      const isStatusToggleable =
                        company.status === 'Active' ||
                        company.status === 'Suspended'
                      const isSuspended = company.status === 'Suspended'
                      const isClosed = company.status === 'Closed'
                      return (
                        <tr key={company.id} className={APP_UI.tableBodyRow}>
                          <td className={APP_UI.tableCellStrong}>
                            {company.companyName}
                          </td>
                          <td className={APP_UI.tableCell}>
                            {company.primaryAdmin?.fullName || '-'}
                          </td>
                          <td className={APP_UI.tableCell}>
                            {company.primaryAdmin?.mobileNumber ||
                              company.mobileNumber ||
                              '-'}
                          </td>
                          <td className={APP_UI.tableCell}>
                            {formatDate(company.createdAt)}
                          </td>
                          <td className="px-4 py-3">
                            <CompanyStatusBadge status={effectiveStatus} />
                          </td>
                          <td className={APP_UI.tableCellActions}>
                            <div className={APP_UI.tableActionsWrap}>
                              <button
                                type="button"
                                onClick={() => openDetails(company.id)}
                                className={APP_UI.rowBtn}
                              >
                                <Eye
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                View
                              </button>
                              {isStatusToggleable ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmState({
                                      kind: 'status',
                                      company,
                                      nextStatus: isSuspended
                                        ? 'Active'
                                        : 'Suspended',
                                    })
                                  }
                                  className={APP_UI.rowBtn}
                                >
                                  <Power
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  {isSuspended ? 'Activate' : 'Deactivate'}
                                </button>
                              ) : null}
                              {isClosed ? (
                                <button
                                  type="button"
                                  onClick={() => setDeletionCompany(company)}
                                  className={APP_UI.rowBtn}
                                >
                                  <Trash2
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Data & Deletion
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className={APP_UI.paginationBar}>
                <span>
                  Showing page {pagination.page} of {pagination.totalPages} (
                  {pagination.total} companies)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pagination.page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className={APP_UI.rowBtn}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={
                      pagination.page >= pagination.totalPages || loading
                    }
                    onClick={() =>
                      setPage((p) => Math.min(pagination.totalPages, p + 1))
                    }
                    className={APP_UI.rowBtn}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      <CompanyDetailsModal
        isOpen={Boolean(detailCompanyId)}
        company={detailState.company}
        auditLogs={detailState.auditLogs}
        loading={detailState.loading}
        error={detailState.error}
        onRetry={() => openDetails(detailCompanyId)}
        onManageDeletion={(company) => setDeletionCompany(company)}
        onClose={() => setDetailCompanyId(null)}
      />

      <CompanyDeletionModal
        isOpen={Boolean(deletionCompany)}
        company={deletionCompany}
        onClose={() => setDeletionCompany(null)}
        onCompleted={async ({ message, refreshOnly } = {}) => {
          if (!refreshOnly && message) {
            setBannerMessage(message)
          }
          await loadCompanies()
        }}
      />

      {confirmState ? (
        <CompanyConfirmModal
          key={`${confirmState.kind}-${confirmState.company?.id}-${confirmState.nextStatus || ''}`}
          isOpen
          title={
            confirmState.nextStatus === 'Suspended'
              ? 'Deactivate Company'
              : 'Activate Company'
          }
          description={
            confirmState.nextStatus === 'Suspended'
              ? `Deactivate "${confirmState.company.companyName}"? Login and protected API access will be blocked for all users of this company without deleting any records.`
              : `Reactivate "${confirmState.company.companyName}"? Login and workspace access will be restored for this company's users.`
          }
          confirmLabel={
            confirmState.nextStatus === 'Suspended' ? 'Deactivate' : 'Activate'
          }
          showReasonInput={confirmState.nextStatus === 'Suspended'}
          onConfirm={handleConfirmAction}
          onClose={() => setConfirmState(null)}
        />
      ) : null}
    </SuperAdminLayout>
  )
}
