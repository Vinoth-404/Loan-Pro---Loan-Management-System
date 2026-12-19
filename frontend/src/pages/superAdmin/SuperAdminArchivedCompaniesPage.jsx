import { useCallback, useEffect, useState } from 'react'
import { Archive, Eye, RefreshCw, RotateCcw, Search } from 'lucide-react'
import CompanyConfirmModal from '../../components/superAdmin/CompanyConfirmModal'
import CompanyDetailsModal from '../../components/superAdmin/CompanyDetailsModal'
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
  restoreSuperAdminCompany,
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

export default function SuperAdminArchivedCompaniesPage() {
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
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

  const [detailCompanyId, setDetailCompanyId] = useState(null)
  const [detailState, setDetailState] = useState({
    loading: false,
    error: '',
    company: null,
    auditLogs: [],
  })

  const [restoreTarget, setRestoreTarget] = useState(null)

  const loadArchived = useCallback(
    async (signal) => {
      setLoading(true)
      setError('')
      try {
        const res = await listSuperAdminCompanies(
          { search, status: 'Archived', page, limit: 15 },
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
          extractSuperAdminApiError(err, 'Unable to load archived companies.')
        )
      } finally {
        setLoading(false)
      }
    },
    [search, page]
  )

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve().then(() => loadArchived(controller.signal))
    return () => controller.abort()
  }, [loadArchived])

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
          'Unable to load archived company details.'
        ),
        company: null,
        auditLogs: [],
      })
    }
  }

  const handleRestore = async () => {
    if (!restoreTarget) return
    const res = await restoreSuperAdminCompany(restoreTarget.id)
    setBannerMessage(res.message || 'Company restored successfully.')
    await loadArchived()
  }

  const handleSearchSubmit = (event) => {
    event.preventDefault()
    setPage(1)
    setSearch(searchInput.trim())
  }

  return (
    <SuperAdminLayout title="Archived Companies">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <p className="text-xs text-[#6B7280]">
            Archived companies preserve all records. Standard recovery is available for{' '}
            {recoveryDays} days from archive date.
          </p>
          <button
            type="button"
            onClick={() => loadArchived()}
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
          <StatusBanner tone="info" title="Restored" message={bannerMessage} />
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
                  placeholder="Search archived company, Admin name, or mobile..."
                  className={APP_UI.filterSearch}
                />
              </div>
              <div className={APP_UI.filterGroup}>
                <button type="submit" className={APP_UI.btnPrimary}>
                  Search
                </button>
                {search ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('')
                      setSearch('')
                      setPage(1)
                    }}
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
            <AppLoadingState message="Loading archived companies..." />
          ) : error && companies.length === 0 ? (
            <AppErrorState message={error} onRetry={() => loadArchived()} />
          ) : companies.length === 0 ? (
            <AppEmptyState
              icon={Archive}
              message="No archived companies found."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className={APP_UI.table}>
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>Company</th>
                      <th className={APP_UI.tableHeadCell}>Registered Admin</th>
                      <th className={APP_UI.tableHeadCell}>Archived On</th>
                      <th className={APP_UI.tableHeadCell}>Recovery Window</th>
                      <th className={APP_UI.tableHeadCellRight}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {companies.map((company) => (
                      <tr key={company.id} className={APP_UI.tableBodyRow}>
                        <td className={APP_UI.tableCellStrong}>
                          {company.companyName}
                        </td>
                        <td className={APP_UI.tableCell}>
                          {company.primaryAdmin?.fullName || '-'}
                        </td>
                        <td className={APP_UI.tableCell}>
                          {formatDate(company.archivedAt)}
                        </td>
                        <td className={APP_UI.tableCell}>
                          {company.canRestore ? (
                            <span className="font-medium text-[#111111]">
                              {company.recoveryDaysRemaining} day
                              {company.recoveryDaysRemaining === 1 ? '' : 's'}{' '}
                              left (until{' '}
                              {formatDate(company.archiveRecoveryUntil)})
                            </span>
                          ) : (
                            <span className="text-[#6B7280]">
                              Recovery Expired (records preserved)
                            </span>
                          )}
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
                            <button
                              type="button"
                              disabled={!company.canRestore}
                              onClick={() => setRestoreTarget(company)}
                              title={
                                company.canRestore
                                  ? 'Restore company to Active status'
                                  : 'Recovery window expired; restoration disabled'
                              }
                              className={APP_UI.rowBtnPrimary}
                            >
                              <RotateCcw
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Restore
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className={APP_UI.paginationBar}>
                <span>
                  Showing page {pagination.page} of {pagination.totalPages} (
                  {pagination.total} archived)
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

      {restoreTarget ? (
        <CompanyConfirmModal
          key={`restore-${restoreTarget.id}`}
          isOpen
          title="Restore Archived Company"
          description={`Restore "${restoreTarget.companyName}" back to Active status? Existing users and financial records will become accessible again immediately.`}
          confirmLabel="Restore Company"
          onConfirm={handleRestore}
          onClose={() => setRestoreTarget(null)}
        />
      ) : null}
    </SuperAdminLayout>
  )
}
