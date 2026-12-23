import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import ModalShell from '../ui/ModalShell'
import PasswordField from '../ui/PasswordField'
import StatusBanner from '../ui/StatusBanner'
import { AppErrorState, AppLoadingState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import { extractSuperAdminApiError } from '../../services/superAdminApi'
import {
  exportSuperAdminCompanyData,
  fetchSuperAdminDeletionEligibility,
  permanentlyDeleteSuperAdminCompany,
  updateSuperAdminCompanyLegalHold,
} from '../../services/superAdminService'
import CompanyStatusBadge from './CompanyStatusBadge'

function formatDateTime(value) {
  if (!value) return 'Not set'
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

export default function CompanyDeletionModal({
  isOpen,
  company,
  onClose,
  onCompleted,
}) {
  const companyId = company?.id || null
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [data, setData] = useState(null)

  const [actionBanner, setActionBanner] = useState({ type: '', message: '' })

  const [isExporting, setIsExporting] = useState(false)

  const [holdReason, setHoldReason] = useState('')
  const [isUpdatingHold, setIsUpdatingHold] = useState(false)

  const [confirmedCompanyName, setConfirmedCompanyName] = useState('')
  const [password, setPassword] = useState('')
  const [finalConfirm, setFinalConfirm] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const loadEligibility = useCallback(
    async (signal) => {
      if (!companyId) return
      setLoading(true)
      setLoadError('')
      try {
        const res = await fetchSuperAdminDeletionEligibility(companyId, signal)
        setData(res)
        setHoldReason(res?.eligibility?.legalHoldReason || '')
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
          return
        }
        setLoadError(
          extractSuperAdminApiError(
            err,
            'Unable to verify permanent deletion eligibility.'
          )
        )
      } finally {
        setLoading(false)
      }
    },
    [companyId]
  )

  useEffect(() => {
    if (!isOpen || !companyId) return undefined
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (controller.signal.aborted) return
      setActionBanner({ type: '', message: '' })
      setConfirmedCompanyName('')
      setPassword('')
      setFinalConfirm(false)
      setDeleteError('')
      loadEligibility(controller.signal)
    })
    return () => controller.abort()
  }, [isOpen, companyId, loadEligibility])

  const eligibility = data?.eligibility || null
  const detailCompany = eligibility || company || null
  const blockers = eligibility?.blockers || []
  const warnings = eligibility?.warnings || []

  const handleDownloadExport = async () => {
    if (!companyId || isExporting) return
    setActionBanner({ type: '', message: '' })
    setIsExporting(true)
    try {
      const result = await exportSuperAdminCompanyData(companyId)
      setActionBanner({
        type: 'info',
        message: `Verified export downloaded (${result.fileName}${
          result.checksum ? `, SHA-256: ${result.checksum.slice(0, 12)}...` : ''
        }).`,
      })
      await loadEligibility()
      if (onCompleted) {
        await onCompleted({ refreshOnly: true })
      }
    } catch (err) {
      setActionBanner({
        type: 'error',
        message: extractSuperAdminApiError(
          err,
          'Unable to download company data export.'
        ),
      })
    } finally {
      setIsExporting(false)
    }
  }

  const handleToggleLegalHold = async (nextHold) => {
    if (!companyId || isUpdatingHold) return
    if (holdReason.trim().length < 5) {
      setActionBanner({
        type: 'error',
        message: 'Enter a reason (at least 5 characters) before updating legal hold.',
      })
      return
    }
    setActionBanner({ type: '', message: '' })
    setIsUpdatingHold(true)
    try {
      const res = await updateSuperAdminCompanyLegalHold(companyId, {
        legalHold: nextHold,
        reason: holdReason.trim(),
      })
      setActionBanner({
        type: 'info',
        message:
          res.message ||
          (nextHold
            ? 'Legal / administrative hold enabled.'
            : 'Legal / administrative hold cleared.'),
      })
      await loadEligibility()
      if (onCompleted) {
        await onCompleted({ refreshOnly: true })
      }
    } catch (err) {
      setActionBanner({
        type: 'error',
        message: extractSuperAdminApiError(
          err,
          'Unable to update legal / administrative hold.'
        ),
      })
    } finally {
      setIsUpdatingHold(false)
    }
  }

  const handlePermanentDelete = async (event) => {
    event.preventDefault()
    if (!companyId || isDeleting || !eligibility?.eligible) return

    setDeleteError('')
    const targetName = String(detailCompany?.companyName || '').trim()
    if (confirmedCompanyName.trim() !== targetName) {
      setDeleteError(
        `Enter the exact company name ("${targetName}") to confirm permanent deletion.`
      )
      return
    }
    if (!password) {
      setDeleteError('Enter your current Super Admin password.')
      return
    }
    if (!finalConfirm) {
      setDeleteError(
        'Check the final irreversible permanent deletion confirmation.'
      )
      return
    }

    setIsDeleting(true)
    try {
      const res = await permanentlyDeleteSuperAdminCompany(companyId, {
        confirmedCompanyName: confirmedCompanyName.trim(),
        password,
        finalConfirm,
      })
      if (onCompleted) {
        await onCompleted({
          message:
            res.message ||
            'Company tenant data and uploaded documents permanently deleted.',
        })
      }
      onClose()
    } catch (err) {
      setDeleteError(
        extractSuperAdminApiError(
          err,
          'Unable to permanently delete company data.'
        )
      )
    } finally {
      setIsDeleting(false)
    }
  }

  const isBusy = isExporting || isUpdatingHold || isDeleting

  return (
    <ModalShell
      isOpen={isOpen}
      title={
        detailCompany
          ? `Retention & Permanent Deletion — ${detailCompany.companyName}`
          : 'Retention & Permanent Deletion'
      }
      subtitle={
        detailCompany ? `Company #${detailCompany.id}` : 'Verifying company...'
      }
      size="lg"
      disabled={isBusy}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 p-6">
        {loading && !data ? (
          <AppLoadingState message="Evaluating retention & deletion eligibility..." />
        ) : loadError && !data ? (
          <AppErrorState
            message={loadError}
            onRetry={() => loadEligibility()}
          />
        ) : detailCompany ? (
          <>
            {actionBanner.message ? (
              <StatusBanner
                tone={actionBanner.type === 'error' ? 'error' : 'info'}
                title={actionBanner.type === 'error' ? 'Action failed' : 'Updated'}
                message={actionBanner.message}
              />
            ) : null}

            <section className={APP_UI.detailSectionCard}>
              <div className={APP_UI.detailSectionHeader}>
                <h3 className="text-sm font-semibold text-[#111111]">
                  Closure & Retention Status
                </h3>
                <CompanyStatusBadge status={detailCompany.status} />
              </div>
              <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-[#6B7280]">Closed At</dt>
                  <dd className="mt-0.5 font-medium text-[#111111]">
                    {formatDateTime(detailCompany.closedAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6B7280]">Configured Retention Period</dt>
                  <dd className="mt-0.5 font-medium text-[#111111]">
                    {eligibility?.retentionDays != null
                      ? `${eligibility.retentionDays} days`
                      : 'Not configured (deletion blocked)'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6B7280]">Retention Expires At</dt>
                  <dd className="mt-0.5 font-medium text-[#111111]">
                    {formatDateTime(detailCompany.retentionExpiresAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6B7280]">Last Verified Export</dt>
                  <dd className="mt-0.5 font-medium text-[#111111]">
                    {eligibility?.exportVerified
                      ? formatDateTime(eligibility.exportGeneratedAt)
                      : 'Not exported yet'}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Step 1: Verified Export */}
            <section className={APP_UI.detailSectionCard}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Sanitized Company Data Export
                  </h3>
                  <p className="mt-0.5 text-xs text-[#6B7280]">
                    Required before permanent deletion. Excludes password hashes,
                    refresh tokens, pending credentials, and encrypted secret blobs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadExport}
                  disabled={isExporting || detailCompany.status === 'Permanently Deleted'}
                  className={APP_UI.btnSecondary}
                >
                  {isExporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Download Verified Export
                </button>
              </div>
              {eligibility?.exportChecksum ? (
                <p className="mt-2 font-mono text-[11px] text-[#4B5563]">
                  Last Checksum (SHA-256): {eligibility.exportChecksum}
                </p>
              ) : null}
            </section>

            {/* Step 2: Legal / Administrative Hold */}
            <section className={APP_UI.detailSectionCard}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#111111]">
                  Legal / Administrative Hold
                </h3>
                <span className="text-xs font-medium text-[#111111]">
                  {detailCompany.legalHold ? 'Active Hold' : 'No Hold'}
                </span>
              </div>
              <div className="mt-3 flex flex-col gap-2.5">
                <textarea
                  rows={2}
                  value={holdReason}
                  onChange={(e) => setHoldReason(e.target.value)}
                  placeholder="Enter reason (min 5 chars) to place or remove a legal/regulatory hold..."
                  disabled={
                    isUpdatingHold ||
                    detailCompany.status === 'Permanently Deleted'
                  }
                  className={APP_UI.inputBase}
                />
                <div className="flex flex-wrap justify-end gap-2">
                  {detailCompany.legalHold ? (
                    <button
                      type="button"
                      onClick={() => handleToggleLegalHold(false)}
                      disabled={isUpdatingHold || holdReason.trim().length < 5}
                      className={APP_UI.btnSecondary}
                    >
                      {isUpdatingHold ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Remove Hold
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleToggleLegalHold(true)}
                      disabled={
                        isUpdatingHold ||
                        holdReason.trim().length < 5 ||
                        detailCompany.status === 'Permanently Deleted'
                      }
                      className={APP_UI.btnSecondary}
                    >
                      {isUpdatingHold ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Place Legal Hold
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Step 3: Eligibility Checks */}
            <section className={APP_UI.detailSectionCard}>
              <h3 className="text-sm font-semibold text-[#111111]">
                Permanent Deletion Eligibility Checks
              </h3>
              {blockers.length > 0 ? (
                <ul className="mt-2.5 space-y-1.5 text-xs text-[#991B1B]">
                  {blockers.map((blocker) => (
                    <li key={blocker} className="flex items-start gap-2">
                      <AlertTriangle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{blocker}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-2.5 flex items-center gap-2 text-xs font-medium text-[#166534]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    All 6 permanent deletion safeguards have passed.
                  </span>
                </div>
              )}

              {warnings.length > 0 ? (
                <div className="mt-3 rounded-lg border border-[#F59E0B] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                  <p className="font-semibold">Operational / Data Warnings</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    {warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>

            {/* Step 4: Permanent Deletion Form */}
            {detailCompany.status === 'Closed' ? (
              <form
                onSubmit={handlePermanentDelete}
                className="flex flex-col gap-3 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-4"
              >
                <div className="flex items-start gap-2.5 text-xs text-[#991B1B]">
                  <Trash2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">
                      Irreversible Permanent Deletion
                    </p>
                    <p className="mt-0.5">
                      Deletes all company users, customers, loans, collections,
                      ledger transactions, audit logs, notifications, and stored
                      KYC/collateral/disbursement documents for{' '}
                      <span className="font-semibold">
                        {detailCompany.companyName}
                      </span>
                      . A scrubbed non-PII tombstone row and platform audit log
                      will remain for compliance.
                    </p>
                  </div>
                </div>

                {deleteError ? (
                  <StatusBanner
                    tone="error"
                    title="Permanent deletion blocked"
                    message={deleteError}
                  />
                ) : null}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="perm-delete-company-name"
                      className="mb-1 block text-xs font-medium text-[#111111]"
                    >
                      Type Exact Company Name ({detailCompany.companyName})
                    </label>
                    <input
                      id="perm-delete-company-name"
                      type="text"
                      value={confirmedCompanyName}
                      onChange={(e) => setConfirmedCompanyName(e.target.value)}
                      disabled={!eligibility?.eligible || isDeleting}
                      placeholder={detailCompany.companyName}
                      className={APP_UI.inputBase}
                    />
                  </div>

                  <PasswordField
                    id="perm-delete-sa-password"
                    label="Super Admin Current Password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={!eligibility?.eligible || isDeleting}
                    autoComplete="current-password"
                  />
                </div>

                <label className="flex items-start gap-2 text-xs text-[#111111]">
                  <input
                    type="checkbox"
                    checked={finalConfirm}
                    onChange={(e) => setFinalConfirm(e.target.checked)}
                    disabled={!eligibility?.eligible || isDeleting}
                    className="mt-0.5 h-4 w-4 rounded border-[#D1D5DB] text-[#111111] focus:ring-[#111111]"
                  />
                  <span>
                    I confirm this company has completed its retention period and
                    export verification, and I authorize irreversible deletion of
                    all company tenant data and files.
                  </span>
                </label>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isDeleting}
                    className={APP_UI.btnSecondary}
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={
                      !eligibility?.eligible ||
                      isDeleting ||
                      confirmedCompanyName.trim() !==
                        String(detailCompany.companyName || '').trim() ||
                      !password ||
                      !finalConfirm
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#7F1D1D] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isDeleting ? (
                      <>
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                        Deleting Permanently...
                      </>
                    ) : (
                      <>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Permanently Delete Company
                      </>
                    )}
                  </button>
                </div>
              </form>
            ) : null}
          </>
        ) : null}
      </div>
    </ModalShell>
  )
}
