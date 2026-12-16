import { useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  formatLoanDate,
  getTodayInputDate,
  INR_FORMATTER,
} from '../../utils/loanFormat'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'

function buildAttemptKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `col-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function validatePaymentInput({
  paymentAmount,
  maxAllowedBalance,
  allowAdvanceAllocation,
  paymentDate,
  paymentMethodId,
}) {
  const errors = {}
  const strAmt = String(paymentAmount ?? '').trim().replace(/,/g, '')
  if (!strAmt) {
    errors.paymentAmount = 'Payment Amount is required.'
  } else if (!/^\d+(?:\.\d{1,2})?$/.test(strAmt)) {
    errors.paymentAmount =
      'Enter a valid positive amount with up to 2 decimal places.'
  } else {
    const num = Number(strAmt)
    if (!Number.isFinite(num) || num <= 0) {
      errors.paymentAmount = 'Payment Amount must be greater than zero.'
    } else if (num > Number(maxAllowedBalance)) {
      errors.paymentAmount = allowAdvanceAllocation
        ? `Payment Amount cannot exceed remaining loan balance (${INR_FORMATTER.format(maxAllowedBalance)}).`
        : `Payment Amount cannot exceed remaining balance (${INR_FORMATTER.format(maxAllowedBalance)}).`
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(paymentDate || '').trim())) {
    errors.paymentDate = 'Valid Payment Date is required.'
  }

  if (!paymentMethodId) {
    errors.paymentMethodId = 'Select a Payment Method.'
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  }
}

export default function CollectPaymentModal({
  isOpen,
  installment,
  paymentMethods = [],
  onClose,
  onSuccess,
  onSubmitPayment,
}) {
  const amountInputRef = useRef(null)
  const attemptKeyRef = useRef(buildAttemptKey())

  const remainingBalance = Number(
    installment?.balanceAmount ?? installment?.remainingAmount ?? 0,
  )
  const loanOutstandingBalance = Math.max(
    remainingBalance,
    Number(installment?.loanOutstandingAmount ?? remainingBalance),
  )
  const canAllocateAdvance = loanOutstandingBalance > remainingBalance
  const dueAmount = Number(
    installment?.installmentAmount ?? installment?.totalDue ?? 0,
  )
  const previousPaid = Number(
    installment?.paidAmount ?? installment?.amountPaid ?? 0,
  )

  const [paymentAmount, setPaymentAmount] = useState(() =>
    remainingBalance > 0 ? remainingBalance.toFixed(2) : '',
  )
  const [allowAdvanceAllocation, setAllowAdvanceAllocation] = useState(false)
  const [paymentDate, setPaymentDate] = useState(() => getTodayInputDate())
  const [paymentMethodId, setPaymentMethodId] = useState(() =>
    paymentMethods[0]?.id ? String(paymentMethods[0].id) : '',
  )
  const [transactionReference, setTransactionReference] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  if (!isOpen || !installment) return null

  const maxAllowedBalance = allowAdvanceAllocation
    ? loanOutstandingBalance
    : remainingBalance

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSubmitting) return
    setFormError('')

    const check = validatePaymentInput({
      paymentAmount,
      maxAllowedBalance,
      allowAdvanceAllocation,
      paymentDate,
      paymentMethodId,
    })

    if (!check.isValid) {
      setFieldErrors(check.errors)
      if (check.errors.paymentAmount) {
        amountInputRef.current?.focus()
      }
      return
    }

    setFieldErrors({})
    setIsSubmitting(true)
    try {
      const response = await onSubmitPayment({
        scheduleId: Number(installment.scheduleId ?? installment.id),
        paymentAmount: String(paymentAmount).trim(),
        paymentDate,
        paymentMethodId: Number(paymentMethodId),
        transactionReference: transactionReference.trim(),
        idempotencyKey: attemptKeyRef.current,
        allowAdvanceAllocation,
      })
      onSuccess?.(response)
    } catch (error) {
      setFormError(extractApiError(error, 'Failed to record payment.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Collect Payment"
      size="md"
      disabled={isSubmitting}
      onClose={onClose}
    >
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4 p-6">
        {formError ? (
          <StatusBanner
            tone="error"
            title="Payment Error"
            message={formError}
          />
        ) : null}

        {/* Read-only Installment Context */}
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4 sm:grid-cols-2">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Customer Name
            </p>
            <p className="mt-0.5 text-sm font-semibold text-[#111111]">
              {installment.customerName}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Loan ID
            </p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-[#111111]">
              {installment.loanCode}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Installment Number
            </p>
            <p className="mt-0.5 text-sm font-medium text-[#111111]">
              #{installment.installmentNumber} ({formatLoanDate(installment.dueDate)})
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Due Amount
            </p>
            <p className="mt-0.5 text-sm font-medium tabular-nums text-[#111111]">
              {INR_FORMATTER.format(dueAmount)}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Previous Paid Amount
            </p>
            <p className="mt-0.5 text-sm font-medium tabular-nums text-[#111111]">
              {INR_FORMATTER.format(previousPaid)}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Remaining Balance
            </p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-[#111111]">
              {INR_FORMATTER.format(remainingBalance)}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="collect-payment-amount"
              className="mb-1.5 block text-xs font-medium text-[#111111]"
            >
              Payment Amount (₹) *
            </label>
            <input
              ref={amountInputRef}
              id="collect-payment-amount"
              type="number"
              step="0.01"
              min="0.01"
              max={remainingBalance}
              value={paymentAmount}
              disabled={isSubmitting}
              aria-invalid={Boolean(fieldErrors.paymentAmount)}
              onChange={(e) => {
                setPaymentAmount(e.target.value)
                if (fieldErrors.paymentAmount) {
                  setFieldErrors((prev) => ({ ...prev, paymentAmount: '' }))
                }
              }}
              className={`h-10 w-full rounded-lg border bg-white px-3 text-sm tabular-nums text-[#111111] focus:outline-none ${
                fieldErrors.paymentAmount
                  ? 'border-red-600 focus:border-red-600'
                  : 'border-[#E5E7EB] focus:border-[#111111]'
              }`}
            />
            {fieldErrors.paymentAmount ? (
              <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                {fieldErrors.paymentAmount}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="collect-payment-date"
              className="mb-1.5 block text-xs font-medium text-[#111111]"
            >
              Payment Date *
            </label>
            <input
              id="collect-payment-date"
              type="date"
              value={paymentDate}
              disabled={isSubmitting}
              aria-invalid={Boolean(fieldErrors.paymentDate)}
              onChange={(e) => {
                setPaymentDate(e.target.value)
                if (fieldErrors.paymentDate) {
                  setFieldErrors((prev) => ({ ...prev, paymentDate: '' }))
                }
              }}
              className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${
                fieldErrors.paymentDate
                  ? 'border-red-600 focus:border-red-600'
                  : 'border-[#E5E7EB] focus:border-[#111111]'
              }`}
            />
            {fieldErrors.paymentDate ? (
              <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                {fieldErrors.paymentDate}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="collect-payment-method"
              className="mb-1.5 block text-xs font-medium text-[#111111]"
            >
              Payment Method *
            </label>
            <select
              id="collect-payment-method"
              value={paymentMethodId}
              disabled={isSubmitting || paymentMethods.length === 0}
              aria-invalid={Boolean(fieldErrors.paymentMethodId)}
              onChange={(e) => {
                setPaymentMethodId(e.target.value)
                if (fieldErrors.paymentMethodId) {
                  setFieldErrors((prev) => ({ ...prev, paymentMethodId: '' }))
                }
              }}
              className={`h-10 w-full rounded-lg border bg-white px-3 text-sm text-[#111111] focus:outline-none ${
                fieldErrors.paymentMethodId
                  ? 'border-red-600 focus:border-red-600'
                  : 'border-[#E5E7EB] focus:border-[#111111]'
              }`}
            >
              <option value="">Select Payment Method</option>
              {paymentMethods.map((pm) => (
                <option key={pm.id} value={pm.id}>
                  {pm.name}
                </option>
              ))}
            </select>
            {fieldErrors.paymentMethodId ? (
              <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                {fieldErrors.paymentMethodId}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="collect-payment-ref"
              className="mb-1.5 block text-xs font-medium text-[#111111]"
            >
              Transaction Reference
            </label>
            <input
              id="collect-payment-ref"
              type="text"
              maxLength={120}
              value={transactionReference}
              disabled={isSubmitting}
              onChange={(e) => setTransactionReference(e.target.value)}
              className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
            />
          </div>
        </div>

        {canAllocateAdvance ? (
          <label className="flex items-start gap-2.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2.5 text-xs text-[#111111]">
            <input
              type="checkbox"
              checked={allowAdvanceAllocation}
              disabled={isSubmitting}
              onChange={(e) => {
                setAllowAdvanceAllocation(e.target.checked)
                if (fieldErrors.paymentAmount) {
                  setFieldErrors((prev) => ({ ...prev, paymentAmount: '' }))
                }
              }}
              className="mt-0.5 h-3.5 w-3.5 rounded border-[#D1D5DB] text-[#111111] focus:ring-[#111111]"
            />
            <span>
              Allocate excess amount across upcoming installments (Advance /
              Multi-installment up to{' '}
              <span className="font-semibold tabular-nums">
                {INR_FORMATTER.format(loanOutstandingBalance)}
              </span>
              )
            </span>
          </label>
        ) : null}

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] hover:border-[#111111] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting || paymentMethods.length === 0}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
          >
            {isSubmitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {isSubmitting ? 'Recording Payment...' : 'Record Payment'}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
