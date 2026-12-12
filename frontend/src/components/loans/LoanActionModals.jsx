import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import { extractApiError } from '../../services/api'
import {
  getTodayInputDate,
  INR_FORMATTER,
  readFileAsUploadPayload,
} from '../../utils/loanFormat'

function ModalDialog({ isOpen, onClose, title, subtitle, maxWidth = '520px', children }) {
  return (
    <ModalShell
      isOpen={isOpen}
      title={title}
      subtitle={subtitle}
      size={maxWidth === '760px' ? 'lg' : 'md'}
      onClose={onClose}
    >
      <div className="p-6">{children}</div>
    </ModalShell>
  )
}

export function ReasonActionModal({
  isOpen,
  title,
  subtitle,
  fieldLabel,
  submitLabel,
  onClose,
  onConfirm,
}) {
  const [reason, setReason] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    if (reason.trim().length < 5) {
      setErrorMsg(`${fieldLabel} must be at least 5 characters.`)
      return
    }
    setErrorMsg('')
    setIsSaving(true)
    try {
      await onConfirm(reason.trim())
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Action could not be completed.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalDialog isOpen={isOpen} onClose={onClose} title={title} subtitle={subtitle}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {errorMsg ? (
          <StatusBanner tone="error" title="Error" message={errorMsg} />
        ) : null}
        <div>
          <label
            htmlFor="loan-action-reason"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            {fieldLabel} *
          </label>
          <textarea
            id="loan-action-reason"
            rows={3}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
          />
        </div>
        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {submitLabel}
          </button>
        </div>
      </form>
    </ModalDialog>
  )
}

export function DisburseLoanModal({
  isOpen,
  loan,
  paymentMethods = [],
  onClose,
  onConfirm,
}) {
  const defaultMethodId = loan?.preferredDisbursementMethodId
    ? String(loan.preferredDisbursementMethodId)
    : paymentMethods[0]?.id
      ? String(paymentMethods[0].id)
      : ''

  const [paymentMethodId, setPaymentMethodId] = useState(defaultMethodId)
  const [transactionReference, setTransactionReference] = useState('')
  const [disbursementDate, setDisbursementDate] = useState(getTodayInputDate())
  const [proofFile, setProofFile] = useState(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const selectedMethod = paymentMethods.find(
    (m) => String(m.id) === String(paymentMethodId),
  )
  const isCash = String(selectedMethod?.code || '').toUpperCase() === 'CASH'
  const netDisbursed =
    Number(loan?.principalAmount || 0) - Number(loan?.processingFeeAmount || 0)

  const handleFileChange = async (file) => {
    if (!file) {
      setProofFile(null)
      return
    }
    try {
      const payload = await readFileAsUploadPayload(file)
      setProofFile(payload)
      setErrorMsg('')
    } catch (err) {
      setErrorMsg(err.message)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    setErrorMsg('')

    if (!paymentMethodId) {
      setErrorMsg('Select a disbursement payment method.')
      return
    }
    if (!isCash && transactionReference.trim().length < 3) {
      setErrorMsg(
        `Transaction reference is required for ${selectedMethod?.name || 'non-cash'} disbursement.`,
      )
      return
    }

    setIsSaving(true)
    try {
      await onConfirm({
        paymentMethodId: Number(paymentMethodId),
        transactionReference: transactionReference.trim(),
        disbursementDate,
        proofFile,
      })
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Failed to record disbursement.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      title="Record Loan Disbursement"
      subtitle={`Loan ${loan?.loanCode} · ${loan?.customerName}`}
      maxWidth="580px"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {errorMsg ? (
          <StatusBanner tone="error" title="Disbursement Error" message={errorMsg} />
        ) : null}

        <dl className="grid grid-cols-3 gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 text-xs">
          <div>
            <dt className="text-[#6B7280]">Principal</dt>
            <dd className="mt-0.5 font-semibold text-[#111111]">
              {INR_FORMATTER.format(loan?.principalAmount || 0)}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Processing Fee</dt>
            <dd className="mt-0.5 font-semibold text-[#111111]">
              {INR_FORMATTER.format(loan?.processingFeeAmount || 0)}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Net Disbursed</dt>
            <dd className="mt-0.5 font-semibold text-[#111111]">
              {INR_FORMATTER.format(netDisbursed)}
            </dd>
          </div>
        </dl>

        <div>
          <label
            htmlFor="disb-method"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Disbursement Method *
          </label>
          <select
            id="disb-method"
            value={paymentMethodId}
            onChange={(e) => setPaymentMethodId(e.target.value)}
            required
            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111]"
          >
            {paymentMethods.map((pm) => (
              <option key={pm.id} value={pm.id}>
                {pm.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="disb-tx-ref"
              className="mb-1.5 block text-xs font-medium text-[#111111]"
            >
              Transaction Reference{!isCash ? ' *' : ''}
            </label>
            <input
              id="disb-tx-ref"
              type="text"
              value={transactionReference}
              onChange={(e) => setTransactionReference(e.target.value)}
              className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111]"
            />
          </div>

          <div>
            <label
              htmlFor="disb-date"
              className="mb-1.5 block text-xs font-medium text-[#111111]"
            >
              Disbursement Date *
            </label>
            <input
              id="disb-date"
              type="date"
              required
              value={disbursementDate}
              onChange={(e) => setDisbursementDate(e.target.value)}
              className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111]"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="disb-proof"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Supporting Proof (PDF / Image)
          </label>
          <input
            id="disb-proof"
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
            className="text-xs text-[#4B5563] file:mr-3 file:rounded file:border file:border-[#E5E7EB] file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#111111]"
          />
          {proofFile ? (
            <p className="mt-1 text-xs text-[#111111]">{proofFile.fileName}</p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Confirm Disbursement
          </button>
        </div>
      </form>
    </ModalDialog>
  )
}

export function AddCollateralModal({ isOpen, onClose, onConfirm }) {
  const [securityType, setSecurityType] = useState('')
  const [estimatedValue, setEstimatedValue] = useState('')
  const [document, setDocument] = useState(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    setErrorMsg('')
    setIsSaving(true)
    try {
      await onConfirm({
        securityType,
        estimatedValue: estimatedValue || '0',
        document,
      })
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Failed to add collateral.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalDialog isOpen={isOpen} onClose={onClose} title="Add Collateral / Security">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {errorMsg ? (
          <StatusBanner tone="error" title="Error" message={errorMsg} />
        ) : null}
        <div>
          <label
            htmlFor="collat-type"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Security Type *
          </label>
          <input
            id="collat-type"
            type="text"
            required
            value={securityType}
            onChange={(e) => setSecurityType(e.target.value)}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] px-3 text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="collat-value"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Estimated Value (₹) *
          </label>
          <input
            id="collat-value"
            type="number"
            min="0"
            step="0.01"
            required
            value={estimatedValue}
            onChange={(e) => setEstimatedValue(e.target.value)}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] px-3 text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="collat-file"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Supporting Document / Photo
          </label>
          <input
            id="collat-file"
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (!f) {
                setDocument(null)
                return
              }
              try {
                setDocument(await readFileAsUploadPayload(f))
                setErrorMsg('')
              } catch (err) {
                setErrorMsg(err.message)
              }
            }}
            className="text-xs text-[#4B5563]"
          />
        </div>
        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Save Collateral
          </button>
        </div>
      </form>
    </ModalDialog>
  )
}

export function AuthorizedCorrectionModal({
  isOpen,
  loan,
  collectors = [],
  onClose,
  onConfirm,
}) {
  const [collectorId, setCollectorId] = useState(
    loan?.assignedCollectorId ? String(loan.assignedCollectorId) : '',
  )
  const [remarks, setRemarks] = useState(loan?.remarks || '')
  const [correctionReason, setCorrectionReason] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    if (correctionReason.trim().length < 5) {
      setErrorMsg('Authorized correction reason must be at least 5 characters.')
      return
    }
    setErrorMsg('')
    setIsSaving(true)
    try {
      await onConfirm({
        assignedCollectorId: collectorId ? Number(collectorId) : null,
        remarks,
        correctionReason: correctionReason.trim(),
      })
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Unable to apply correction.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      title="Authorized Post-Approval Correction"
      subtitle="Original approved principal, rate, and schedule remain locked. Changes are permanently audited."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {errorMsg ? (
          <StatusBanner tone="error" title="Error" message={errorMsg} />
        ) : null}
        <div>
          <label
            htmlFor="corr-collector"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Assigned Collector
          </label>
          <select
            id="corr-collector"
            value={collectorId}
            onChange={(e) => setCollectorId(e.target.value)}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] px-3 text-sm"
          >
            <option value="">Unassigned</option>
            {collectors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} (@{c.username})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor="corr-remarks"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Remarks
          </label>
          <input
            id="corr-remarks"
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] px-3 text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="corr-reason"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Mandatory Correction Reason *
          </label>
          <textarea
            id="corr-reason"
            rows={2}
            required
            value={correctionReason}
            onChange={(e) => setCorrectionReason(e.target.value)}
            className="w-full rounded-lg border border-[#E5E7EB] p-3 text-sm"
          />
        </div>
        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Apply Correction
          </button>
        </div>
      </form>
    </ModalDialog>
  )
}

export function ManageCollectorModal({
  isOpen,
  loan,
  collectors = [],
  onClose,
  onConfirm,
}) {
  const [collectorId, setCollectorId] = useState(
    loan?.assignedCollectorId ? String(loan.assignedCollectorId) : '',
  )
  const [remarks, setRemarks] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  if (!isOpen || !loan) return null

  const hasInactiveAssigned =
    Boolean(loan.assignedCollectorId) &&
    !collectors.some(
      (col) => String(col.id) === String(loan.assignedCollectorId),
    )

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    setErrorMsg('')
    setIsSaving(true)
    try {
      await onConfirm({
        assignedCollectorId: collectorId ? Number(collectorId) : null,
        remarks: remarks.trim(),
      })
    } catch (err) {
      setErrorMsg(
        extractApiError(err, 'Unable to update collector assignment.'),
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      title="Manage Loan Collector"
      subtitle="Assign, change, or remove the active Collector responsible for this loan."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {errorMsg ? (
          <StatusBanner tone="error" title="Error" message={errorMsg} />
        ) : null}

        <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3 text-xs sm:grid-cols-2">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Loan ID
            </p>
            <p className="mt-0.5 font-mono font-semibold text-[#111111]">
              {loan.loanCode}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Customer Name
            </p>
            <p className="mt-0.5 font-semibold text-[#111111]">
              {loan.customerName}
            </p>
          </div>
          <div className="sm:col-span-2">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Current Assigned Collector
            </p>
            <p className="mt-0.5 font-medium text-[#111111]">
              {loan.assignedCollectorName || 'Unassigned'}
            </p>
          </div>
        </div>

        <div>
          <label
            htmlFor="manage-loan-collector"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Assigned Collector
          </label>
          <select
            id="manage-loan-collector"
            value={collectorId}
            disabled={isSaving}
            onChange={(e) => setCollectorId(e.target.value)}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value="">Unassigned</option>
            {collectors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} (@{c.username})
              </option>
            ))}
            {hasInactiveAssigned ? (
              <option value={String(loan.assignedCollectorId)} disabled>
                {loan.assignedCollectorName} (Inactive)
              </option>
            ) : null}
          </select>
        </div>

        <div>
          <label
            htmlFor="manage-collector-remarks"
            className="mb-1.5 block text-xs font-medium text-[#111111]"
          >
            Remarks (Optional)
          </label>
          <textarea
            id="manage-collector-remarks"
            rows={2}
            maxLength={255}
            disabled={isSaving}
            placeholder="Optional assignment note for loan audit history..."
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {isSaving ? 'Saving...' : 'Save Assignment'}
          </button>
        </div>
      </form>
    </ModalDialog>
  )
}

export function FilePreviewModal({ preview, onClose }) {
  const isPdf = preview?.mimeType === 'application/pdf'
  return (
    <ModalDialog
      isOpen={Boolean(preview)}
      onClose={onClose}
      title={preview?.title || 'Document Preview'}
      subtitle={preview?.fileName}
      maxWidth="760px"
    >
      {preview ? (
        isPdf ? (
          <iframe
            title={preview.fileName}
            src={preview.url}
            className="h-[65vh] w-full rounded-lg border border-[#E5E7EB]"
          />
        ) : (
          <img
            src={preview.url}
            alt={preview.fileName}
            className="mx-auto max-h-[65vh] rounded-lg border border-[#E5E7EB] object-contain"
          />
        )
      ) : null}
    </ModalDialog>
  )
}
