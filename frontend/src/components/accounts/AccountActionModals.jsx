import { useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { extractApiError } from '../../services/api'
import {
  formatLoanDate,
  formatLoanDateTime,
  getTodayInputDate,
  INR_FORMATTER,
} from '../../utils/loanFormat'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import { ACCOUNTS_UI } from './accountsUiTokens'

function buildAttemptKey(prefix = 'acc') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function findDefaultAccountId(paymentMethodId, paymentMethods = [], accounts = []) {
  if (!accounts.length) return ''
  const pm = paymentMethods.find(
    (item) => String(item.id) === String(paymentMethodId),
  )
  const targetType =
    pm?.code === 'CASH' || String(pm?.name || '').toLowerCase() === 'cash'
      ? 'Cash'
      : 'Bank'
  const match =
    accounts.find((acc) => acc.accountType === targetType) || accounts[0]
  return match?.id ? String(match.id) : ''
}

function AccountsModalFooter({ isSaving, onClose, submitLabel }) {
  return (
    <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
      <button
        type="button"
        disabled={isSaving}
        onClick={onClose}
        className={ACCOUNTS_UI.modalBtnCancel}
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={isSaving}
        className={ACCOUNTS_UI.modalBtnPrimary}
      >
        {isSaving ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : null}
        {submitLabel}
      </button>
    </div>
  )
}

export function IncomeFormModal({
  isOpen,
  incomeCategories = [],
  paymentMethods = [],
  accounts = [],
  onClose,
  onSave,
}) {
  const keyRef = useRef(buildAttemptKey('inc'))
  const initialPmId = paymentMethods[0]?.id ? String(paymentMethods[0].id) : ''
  const [category, setCategory] = useState(
    () => incomeCategories[0] || 'Other Income',
  )
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(() => getTodayInputDate())
  const [paymentMethodId, setPaymentMethodId] = useState(initialPmId)
  const [accountId, setAccountId] = useState(() =>
    findDefaultAccountId(initialPmId, paymentMethods, accounts),
  )
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    const num = Number(amount)
    if (!category) {
      setError('Income Category is required.')
      return
    }
    if (!Number.isFinite(num) || num <= 0) {
      setError('Amount must be greater than zero.')
      return
    }
    if (!paymentMethodId) {
      setError('Select a Payment Method.')
      return
    }

    setError('')
    setIsSaving(true)
    try {
      await onSave({
        category,
        amount: String(amount).trim(),
        date,
        paymentMethodId: Number(paymentMethodId),
        ...(accountId ? { accountId: Number(accountId) } : {}),
        idempotencyKey: keyRef.current,
      })
      onClose()
    } catch (err) {
      setError(extractApiError(err, 'Unable to record income.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Add Income"
      size="md"
      onClose={onClose}
      disabled={isSaving}
    >
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4 p-6">
        {error ? <StatusBanner tone="error" message={error} /> : null}

        <div>
          <label htmlFor="acc-inc-category" className={ACCOUNTS_UI.modalLabel}>
            Income Category *
          </label>
          <select
            id="acc-inc-category"
            value={category}
            disabled={isSaving}
            onChange={(e) => setCategory(e.target.value)}
            className={ACCOUNTS_UI.modalInput}
          >
            {incomeCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="acc-inc-amount" className={ACCOUNTS_UI.modalLabel}>
              Amount (₹) *
            </label>
            <input
              id="acc-inc-amount"
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              disabled={isSaving}
              onChange={(e) => setAmount(e.target.value)}
              className={`${ACCOUNTS_UI.modalInput} tabular-nums`}
            />
          </div>

          <div>
            <label htmlFor="acc-inc-date" className={ACCOUNTS_UI.modalLabel}>
              Date *
            </label>
            <input
              id="acc-inc-date"
              type="date"
              value={date}
              disabled={isSaving}
              onChange={(e) => setDate(e.target.value)}
              className={ACCOUNTS_UI.modalInput}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="acc-inc-method" className={ACCOUNTS_UI.modalLabel}>
              Payment Method *
            </label>
            <select
              id="acc-inc-method"
              value={paymentMethodId}
              disabled={isSaving}
              onChange={(e) => {
                const nextPm = e.target.value
                setPaymentMethodId(nextPm)
                setAccountId(
                  findDefaultAccountId(nextPm, paymentMethods, accounts),
                )
              }}
              className={ACCOUNTS_UI.modalInput}
            >
              <option value="">Select Payment Method</option>
              {paymentMethods.map((pm) => (
                <option key={pm.id} value={pm.id}>
                  {pm.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="acc-inc-account" className={ACCOUNTS_UI.modalLabel}>
              Received Into *
            </label>
            <select
              id="acc-inc-account"
              value={accountId}
              disabled={isSaving}
              onChange={(e) => setAccountId(e.target.value)}
              className={ACCOUNTS_UI.modalInput}
            >
              <option value="">Default Account</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.accountName} ({acc.accountType})
                </option>
              ))}
            </select>
          </div>
        </div>

        <AccountsModalFooter
          isSaving={isSaving}
          onClose={onClose}
          submitLabel="Save Income"
        />
      </form>
    </ModalShell>
  )
}

export function ExpenseFormModal({
  isOpen,
  expenseCategories = [],
  paymentMethods = [],
  accounts = [],
  onClose,
  onSave,
}) {
  const keyRef = useRef(buildAttemptKey('exp'))
  const initialPmId = paymentMethods[0]?.id ? String(paymentMethods[0].id) : ''
  const [selectedKey, setSelectedKey] = useState(() => {
    const first = expenseCategories[0]
    return first ? (first.id ? `id:${first.id}` : `name:${first.name}`) : 'name:Office Rent'
  })
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(() => getTodayInputDate())
  const [paymentMethodId, setPaymentMethodId] = useState(initialPmId)
  const [accountId, setAccountId] = useState(() =>
    findDefaultAccountId(initialPmId, paymentMethods, accounts),
  )
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSaving) return
    const num = Number(amount)
    if (!selectedKey) {
      setError('Expense Category is required.')
      return
    }
    if (!Number.isFinite(num) || num <= 0) {
      setError('Amount must be greater than zero.')
      return
    }
    if (!paymentMethodId) {
      setError('Select a Payment Method.')
      return
    }

    const payload = {
      amount: String(amount).trim(),
      date,
      paymentMethodId: Number(paymentMethodId),
      ...(accountId ? { accountId: Number(accountId) } : {}),
      idempotencyKey: keyRef.current,
    }
    if (selectedKey.startsWith('id:')) {
      payload.expenseCategoryId = Number(selectedKey.slice(3))
    } else {
      payload.expenseCategory = selectedKey.slice(5)
    }

    setError('')
    setIsSaving(true)
    try {
      await onSave(payload)
      onClose()
    } catch (err) {
      setError(extractApiError(err, 'Unable to record expense.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ModalShell
      isOpen={isOpen}
      title="Add Expense"
      size="md"
      onClose={onClose}
      disabled={isSaving}
    >
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4 p-6">
        {error ? <StatusBanner tone="error" message={error} /> : null}

        <div>
          <label htmlFor="acc-exp-category" className={ACCOUNTS_UI.modalLabel}>
            Expense Category *
          </label>
          <select
            id="acc-exp-category"
            value={selectedKey}
            disabled={isSaving}
            onChange={(e) => setSelectedKey(e.target.value)}
            className={ACCOUNTS_UI.modalInput}
          >
            {expenseCategories.map((cat) => {
              const val = cat.id ? `id:${cat.id}` : `name:${cat.name}`
              return (
                <option key={val} value={val}>
                  {cat.name}
                </option>
              )
            })}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="acc-exp-amount" className={ACCOUNTS_UI.modalLabel}>
              Amount (₹) *
            </label>
            <input
              id="acc-exp-amount"
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              disabled={isSaving}
              onChange={(e) => setAmount(e.target.value)}
              className={`${ACCOUNTS_UI.modalInput} tabular-nums`}
            />
          </div>

          <div>
            <label htmlFor="acc-exp-date" className={ACCOUNTS_UI.modalLabel}>
              Date *
            </label>
            <input
              id="acc-exp-date"
              type="date"
              value={date}
              disabled={isSaving}
              onChange={(e) => setDate(e.target.value)}
              className={ACCOUNTS_UI.modalInput}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="acc-exp-method" className={ACCOUNTS_UI.modalLabel}>
              Payment Method *
            </label>
            <select
              id="acc-exp-method"
              value={paymentMethodId}
              disabled={isSaving}
              onChange={(e) => {
                const nextPm = e.target.value
                setPaymentMethodId(nextPm)
                setAccountId(
                  findDefaultAccountId(nextPm, paymentMethods, accounts),
                )
              }}
              className={ACCOUNTS_UI.modalInput}
            >
              <option value="">Select Payment Method</option>
              {paymentMethods.map((pm) => (
                <option key={pm.id} value={pm.id}>
                  {pm.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="acc-exp-account" className={ACCOUNTS_UI.modalLabel}>
              Paid From *
            </label>
            <select
              id="acc-exp-account"
              value={accountId}
              disabled={isSaving}
              onChange={(e) => setAccountId(e.target.value)}
              className={ACCOUNTS_UI.modalInput}
            >
              <option value="">Default Account</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.accountName} ({acc.accountType})
                </option>
              ))}
            </select>
          </div>
        </div>

        <AccountsModalFooter
          isSaving={isSaving}
          onClose={onClose}
          submitLabel="Save Expense"
        />
      </form>
    </ModalShell>
  )
}

export function TransactionDetailModal({ transaction, onClose }) {
  if (!transaction) return null
  return (
    <ModalShell
      isOpen={Boolean(transaction)}
      title={`Transaction ${transaction.transactionCode}`}
      size="md"
      onClose={onClose}
      disabled={false}
    >
      <div className="p-6">
        <dl className="grid grid-cols-1 gap-4 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-[#6B7280]">Transaction ID</dt>
            <dd className="mt-0.5 font-mono font-semibold text-[#111111]">
              {transaction.transactionCode}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Date</dt>
            <dd className="mt-0.5 font-medium text-[#111111]">
              {formatLoanDate(transaction.date)}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Transaction Type</dt>
            <dd className="mt-0.5 font-medium text-[#111111]">
              {transaction.transactionType}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Category</dt>
            <dd className="mt-0.5 font-medium text-[#111111]">
              {transaction.category}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Amount</dt>
            <dd className="mt-0.5 font-semibold tabular-nums text-[#111111]">
              {INR_FORMATTER.format(transaction.amount)}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Payment Method</dt>
            <dd className="mt-0.5 font-medium text-[#111111]">
              {transaction.paymentMethod}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Account</dt>
            <dd className="mt-0.5 font-medium text-[#111111]">
              {transaction.accountName}
              {transaction.relatedAccountName
                ? ` → ${transaction.relatedAccountName}`
                : ''}
            </dd>
          </div>
          <div>
            <dt className="text-[#6B7280]">Recorded By</dt>
            <dd className="mt-0.5 font-medium text-[#111111]">
              {transaction.recordedByName}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-[#6B7280]">Recorded At</dt>
            <dd className="mt-0.5 font-medium text-[#4B5563]">
              {formatLoanDateTime(transaction.createdAt)}
            </dd>
          </div>
        </dl>
      </div>
    </ModalShell>
  )
}
