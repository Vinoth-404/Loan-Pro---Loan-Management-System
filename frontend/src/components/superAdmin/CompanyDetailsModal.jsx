import ModalShell from '../ui/ModalShell'
import { APP_UI } from '../ui/layoutTokens'
import { AppErrorState, AppLoadingState } from '../ui/DataStates'
import CompanyStatusBadge from './CompanyStatusBadge'

function formatDateTime(value) {
  if (!value) return '-'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function CompanyDetailsModal({
  isOpen,
  company,
  auditLogs = [],
  loading = false,
  error = '',
  onRetry,
  onManageDeletion,
  onClose,
}) {
  return (
    <ModalShell
      isOpen={isOpen}
      title={company ? company.companyName : 'Company Registration Details'}
      subtitle={
        company
          ? `Company #${company.id} • Registered ${formatDateTime(company.createdAt)}`
          : 'Loading registration details...'
      }
      size="lg"
      onClose={onClose}
    >
      <div className="flex flex-col gap-5 p-6">
        {loading ? (
          <AppLoadingState message="Loading company registration details..." />
        ) : error ? (
          <AppErrorState message={error} onRetry={onRetry} />
        ) : company ? (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <section className={APP_UI.detailSectionCard}>
                <div className={APP_UI.detailSectionHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Company Details
                  </h3>
                  <CompanyStatusBadge
                    status={company.effectiveStatus || company.status}
                  />
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-2.5 text-xs">
                  <div>
                    <dt className="text-[#6B7280]">Company Name</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {company.companyName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Contact Number</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {company.mobileNumber || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Company Email</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {company.email || 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Registered Date</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {formatDateTime(company.createdAt)}
                    </dd>
                  </div>
                  {company.suspendedAt ? (
                    <div>
                      <dt className="text-[#6B7280]">Suspended At</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {formatDateTime(company.suspendedAt)}
                      </dd>
                    </div>
                  ) : null}
                  {company.statusReason ? (
                    <div>
                      <dt className="text-[#6B7280]">Status Reason</dt>
                      <dd className="mt-0.5 text-[#111111]">
                        {company.statusReason}
                      </dd>
                    </div>
                  ) : null}
                  {company.closedAt ? (
                    <div>
                      <dt className="text-[#6B7280]">Closed At</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {formatDateTime(company.closedAt)}
                      </dd>
                    </div>
                  ) : null}
                  {company.retentionExpiresAt ? (
                    <div>
                      <dt className="text-[#6B7280]">Retention Expires</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {formatDateTime(company.retentionExpiresAt)}
                      </dd>
                    </div>
                  ) : null}
                  {company.legalHold ? (
                    <div>
                      <dt className="text-[#6B7280]">Legal Hold</dt>
                      <dd className="mt-0.5 font-medium text-[#92400E]">
                        Active
                        {company.legalHoldReason
                          ? ` — ${company.legalHoldReason}`
                          : ''}
                      </dd>
                    </div>
                  ) : null}
                  {company.lastExportVerifiedAt ? (
                    <div>
                      <dt className="text-[#6B7280]">Last Verified Export</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {formatDateTime(company.lastExportVerifiedAt)}
                      </dd>
                    </div>
                  ) : null}
                  {company.permanentlyDeletedAt ? (
                    <div>
                      <dt className="text-[#6B7280]">Permanently Deleted</dt>
                      <dd className="mt-0.5 font-medium text-[#991B1B]">
                        {formatDateTime(company.permanentlyDeletedAt)}
                      </dd>
                    </div>
                  ) : null}
                </dl>
                {company.status === 'Closed' && onManageDeletion ? (
                  <div className="mt-3 border-t border-[#E5E7EB] pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        onManageDeletion(company)
                      }}
                      className={APP_UI.btnSecondary}
                    >
                      Manage Export, Hold & Permanent Deletion
                    </button>
                  </div>
                ) : null}
              </section>

              <section className={APP_UI.detailSectionCard}>
                <div className={APP_UI.detailSectionHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Registered Admin
                  </h3>
                  <span className="text-[11px] font-medium text-[#6B7280]">
                    {company.primaryAdmin?.status || 'Unknown'}
                  </span>
                </div>
                {company.primaryAdmin ? (
                  <dl className="mt-3 grid grid-cols-1 gap-2.5 text-xs">
                    <div>
                      <dt className="text-[#6B7280]">Admin Full Name</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {company.primaryAdmin.fullName}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B7280]">Username</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {company.primaryAdmin.username}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B7280]">Admin Mobile Number</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {company.primaryAdmin.mobileNumber || '-'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#6B7280]">Admin Email</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {company.primaryAdmin.email || 'Not provided'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-3 text-xs text-[#6B7280]">
                    No primary registered Admin linked.
                  </p>
                )}
              </section>
            </div>

            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <h3 className="text-sm font-semibold text-[#111111]">
                  Platform Audit History
                </h3>
              </div>
              {auditLogs.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#6B7280]">
                  No Super Admin actions recorded for this company yet.
                </div>
              ) : (
                <ul className="divide-y divide-[#E5E7EB] text-xs">
                  {auditLogs.map((log) => (
                    <li
                      key={log.id}
                      className="flex flex-wrap items-start justify-between gap-2 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#111111]">
                          {log.summary}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#6B7280]">
                          {log.eventType} • By {log.actorName} (@
                          {log.actorUsername})
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] text-[#6B7280]">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </div>
    </ModalShell>
  )
}
