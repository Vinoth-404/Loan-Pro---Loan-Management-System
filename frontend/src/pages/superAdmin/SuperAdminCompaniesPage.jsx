import { useCallback, useEffect, useState } from 'react'
import {
  Archive,
  Building2,
  Eye,
  Pencil,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react'
import CompanyConfirmModal from '../../components/superAdmin/CompanyConfirmModal'
import CompanyDetailsModal from '../../components/superAdmin/CompanyDetailsModal'
import CompanyEditModal from '../../components/superAdmin/CompanyEditModal'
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
  archiveSuperAdminCompany,
  fetchSuperAdminCompanyDetail,
  listSuperAdminCompanies,
  updateSuperAdminCompany,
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
  const [recoveryDays, setRecoveryDays] = useState(30)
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

  // Edit modal state
  const [editingCompany, setEditingCompany] = useState(null)

  // Confirmation modal state
  const [confirmState, setConfirmState] = useState(null)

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
        if (res.recoveryPeriodDays) {
          setRecoveryDays(res.recoveryPeriodDays)
        }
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

  const handleSaveEdit = async (companyId, payload) => {
    const res = await updateSuperAdminCompany(companyId, payload)
    setBannerMessage(res.message || 'Company details updated.')
    await loadCompanies()
  }

  const handleConfirmAction = async (reason) => {
    if (!confirmState) return
    if (confirmState.kind === 'status') {
      const res = await updateSuperAdminCompanyStatus(confirmState.company.id, {
        status: confirmState.nextStatus,
        reason,
      })
      setBannerMessage(res.message || 'Company status updated.')
    } else if (confirmState.kind === 'archive') {
      const res = await archiveSuperAdminCompany(confirmState.company.id, {
        reason,
      })
      setBannerMessage(res.message || 'Company archived.')
    }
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
        <div className={APP_UI.pageHeaderBar}>
          <p className="text-xs text-[#6B7280]">
            Manage registered company workspaces, primary Admins, and account status.
          </p>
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
              <div className="relative min-w-[240px] flex-1">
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
                  <option value="Archived">Archived</option>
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
              <div className="overflow-x-auto">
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
                      const isArchived = company.status === 'Archived'
                      const isSuspended = company.status === 'Suspended'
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
                            <CompanyStatusBadge status={company.status} />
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
                              {!isArchived ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setEditingCompany(company)}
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
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmState({
                                        kind: 'archive',
                                        company,
                                      })
                                    }
                                    className={APP_UI.rowBtn}
                                  >
                                    <Archive
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    Archive
                                  </button>
                                </>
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
        onClose={() => setDetailCompanyId(null)}
      />

      {editingCompany ? (
        <CompanyEditModal
          key={editingCompany.id}
          isOpen
          company={editingCompany}
          onSave={handleSaveEdit}
          onClose={() => setEditingCompany(null)}
        />
      ) : null}

      {confirmState ? (
        <CompanyConfirmModal
          key={`${confirmState.kind}-${confirmState.company?.id}-${confirmState.nextStatus || ''}`}
          isOpen
          title={
            confirmState.kind === 'archive'
              ? 'Archive Company'
              : confirmState.nextStatus === 'Suspended'
                ? 'Deactivate Company'
                : 'Activate Company'
          }
          description={
            confirmState.kind === 'archive'
              ? `Archive "${confirmState.company.companyName}"? All company users will lose login and API access, while all company and financial records remain preserved. Standard restoration stays available for ${recoveryDays} days.`
              : confirmState.nextStatus === 'Suspended'
                ? `Deactivate "${confirmState.company.companyName}"? Login and protected API access will be blocked for all users of this company without deleting any records.`
                : `Reactivate "${confirmState.company.companyName}"? Login and workspace access will be restored for this company's users.`
          }
          confirmLabel={
            confirmState.kind === 'archive'
              ? 'Archive Company'
              : confirmState.nextStatus === 'Suspended'
                ? 'Deactivate'
                : 'Activate'
          }
          showReasonInput={
            confirmState.kind === 'archive' ||
            confirmState.nextStatus === 'Suspended'
          }
          onConfirm={handleConfirmAction}
          onClose={() => setConfirmState(null)}
        />
      ) : null}
    </SuperAdminLayout>
  )
}
