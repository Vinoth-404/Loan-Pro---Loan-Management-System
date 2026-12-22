import { APP_UI } from '../ui/layoutTokens'
import { AppErrorState, AppLoadingState } from '../ui/DataStates'
import ModalShell from '../ui/ModalShell'

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function StatusPill({ status }) {
  const isDark = status === 'Pending' || status === 'Approved'
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
        isDark
          ? 'border-[#111111] bg-[#111111] text-white'
          : 'border-[#D1D5DB] bg-[#F3F4F6] text-[#111111]'
      }`}
    >
      {status}
    </span>
  )
}

export default function DeletionRequestDetailModal({
  isOpen,
  request,
  eligibleReplacementAdmins = [],
  loading = false,
  error = '',
  onRetry,
  onClose,
}) {
  return (
    <ModalShell
      isOpen={isOpen}
      title={request ? `Deletion Request #${request.id}` : 'Request Details'}
      subtitle={
        request
          ? `Submitted ${formatDateTime(request.requestedAt)}`
          : 'Loading request details...'
      }
      size="lg"
      onClose={onClose}
    >
      <div className="flex flex-col gap-5 p-6">
        {loading ? (
          <AppLoadingState message="Loading deletion request details..." />
        ) : error ? (
          <AppErrorState message={error} onRetry={onRetry} />
        ) : request ? (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <section className={APP_UI.detailSectionCard}>
                <div className={APP_UI.detailSectionHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Requesting Admin
                  </h3>
                  <StatusPill status={request.status} />
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-2.5 text-xs">
                  <div>
                    <dt className="text-[#6B7280]">Admin Name</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {request.requestedAdmin?.fullName || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Username</dt>
                    <dd className="mt-0.5 font-mono font-medium text-[#111111]">
                      @{request.requestedAdmin?.username || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Registered Mobile Number</dt>
                    <dd className="mt-0.5 font-mono font-medium text-[#111111]">
                      {request.requestedAdmin?.mobileNumber || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Email</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {request.requestedAdmin?.email || 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Account Status</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {request.requestedAdmin?.status || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Primary Admin Role</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {request.isPrimaryAdmin
                        ? 'Yes — Ownership transfer required before approval'
                        : 'No — Secondary Admin'}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className={APP_UI.detailSectionCard}>
                <div className={APP_UI.detailSectionHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Company &amp; Review Details
                  </h3>
                  <span className="text-[11px] font-medium text-[#6B7280]">
                    Company #{request.company?.id}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-2.5 text-xs">
                  <div>
                    <dt className="text-[#6B7280]">Company Name</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {request.company?.companyName || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Company Status</dt>
                    <dd className="mt-0.5 font-medium text-[#111111]">
                      {request.company?.status || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#6B7280]">Request Reason</dt>
                    <dd className="mt-0.5 break-words text-[#111111]">
                      {request.requestReason || '—'}
                    </dd>
                  </div>
                  {request.reviewedBy ? (
                    <div>
                      <dt className="text-[#6B7280]">Reviewed By</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {request.reviewedBy.fullName} (@
                        {request.reviewedBy.username})
                      </dd>
                    </div>
                  ) : null}
                  {request.reviewedAt ? (
                    <div>
                      <dt className="text-[#6B7280]">Reviewed At</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {formatDateTime(request.reviewedAt)}
                      </dd>
                    </div>
                  ) : null}
                  {request.cancelledAt ? (
                    <div>
                      <dt className="text-[#6B7280]">Cancelled At</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {formatDateTime(request.cancelledAt)}
                      </dd>
                    </div>
                  ) : null}
                  {request.reviewReason ? (
                    <div>
                      <dt className="text-[#6B7280]">
                        {request.status === 'Rejected'
                          ? 'Rejection Reason'
                          : 'Review Note'}
                      </dt>
                      <dd className="mt-0.5 break-words text-[#111111]">
                        {request.reviewReason}
                      </dd>
                    </div>
                  ) : null}
                  {request.replacementPrimaryAdmin ? (
                    <div>
                      <dt className="text-[#6B7280]">
                        Transferred Primary Ownership To
                      </dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {request.replacementPrimaryAdmin.fullName} (@
                        {request.replacementPrimaryAdmin.username})
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </section>
            </div>

            {request.status === 'Pending' && request.isPrimaryAdmin ? (
              <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4 text-xs text-[#374151]">
                {eligibleReplacementAdmins.length > 0 ? (
                  <p>
                    <span className="font-semibold text-[#111111]">
                      Eligible replacement Admins in {request.company?.companyName}:
                    </span>{' '}
                    {eligibleReplacementAdmins
                      .map((a) => `${a.fullName} (@${a.username})`)
                      .join(', ')}
                  </p>
                ) : (
                  <p className="font-medium text-[#111111]">
                    No other Active Admin exists in {request.company?.companyName}.
                    The company must appoint another Active Admin before this
                    Primary Admin deletion request can be approved.
                  </p>
                )}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </ModalShell>
  )
}
