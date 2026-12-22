import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Wallet,
} from 'lucide-react'
import { formatLoanDate, INR_FORMATTER } from '../../utils/loanFormat'
import AdminLayout from '../dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import StatusBanner from '../ui/StatusBanner'
import { ACCOUNTS_UI, formatTxnAccount } from './accountsUiTokens'

export function AccountsPageShell({
  title,
  actions = null,
  banner = null,
  filterBar = null,
  children,
}) {
  return (
    <AdminLayout title={title}>
      <div className={APP_UI.pageContainer}>
        {actions ? <div className={ACCOUNTS_UI.actionBar}>{actions}</div> : null}

        {banner ? (
          <StatusBanner
            tone={banner.tone}
            title={banner.title}
            message={banner.message}
          />
        ) : null}

        {filterBar ? (
          <div className={ACCOUNTS_UI.filterBar}>{filterBar}</div>
        ) : null}

        {children}
      </div>
    </AdminLayout>
  )
}

export function AccountsMetricCard({ label, value, badge = null }) {
  return (
    <div className={APP_UI.metricCard}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <p className="truncate text-xs font-medium uppercase tracking-wider text-[#6B7280]">
          {label}
        </p>
        {badge ? (
          <span className="shrink-0 rounded-full border border-[#E5E7EB] px-2 py-0.5 text-[11px] font-medium text-[#4B5563]">
            {badge}
          </span>
        ) : null}
      </div>
      <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
        {value === null || value === undefined
          ? '—'
          : INR_FORMATTER.format(Number(value))}
      </p>
    </div>
  )
}

export function AccountsLoadingState({ message = 'Loading...' }) {
  return <AppLoadingState message={message} />
}

export function AccountsErrorState({ message, onRetry }) {
  return <AppErrorState message={message} onRetry={onRetry} />
}

export function AccountsEmptyState({ message = 'No records found.' }) {
  return <AppEmptyState icon={Wallet} message={message} />
}

export function AccountsPagination({ pagination, onPageChange }) {
  if (!pagination || pagination.total <= 0) return null

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] bg-white px-4 py-3 text-xs text-[#6B7280]">
      <p>
        Total:{' '}
        <span className="font-medium text-[#111111]">{pagination.total}</span>
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={pagination.page <= 1}
          onClick={() => onPageChange(Math.max(1, pagination.page - 1))}
          className={ACCOUNTS_UI.rowBtn}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Previous
        </button>
        <span className="px-2 font-medium text-[#111111]">
          Page {pagination.page} of {pagination.totalPages}
        </span>
        <button
          type="button"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() =>
            onPageChange(Math.min(pagination.totalPages, pagination.page + 1))
          }
          className={ACCOUNTS_UI.rowBtn}
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export function AccountsEqualColGroup({ columns }) {
  const width = `${100 / columns}%`
  return (
    <colgroup>
      {Array.from({ length: columns }, (_, index) => (
        <col key={index} style={{ width }} />
      ))}
    </colgroup>
  )
}

export function AccountsTransactionTable({
  variant = 'transactions',
  rows,
  isLoading,
  errorMessage,
  emptyMessage = 'No transactions found.',
  onRetry,
  onViewDetail,
}) {
  const isIncome = variant === 'income'
  const isExpense = variant === 'expenses'
  const colSpan = isIncome || isExpense ? 6 : 7
  const minWidthClass =
    colSpan === 6 ? ACCOUNTS_UI.tableMin6 : ACCOUNTS_UI.tableMin7

  return (
    <>
      <div className="md:hidden">
        {isLoading ? (
          <AccountsLoadingState message="Loading transactions..." />
        ) : errorMessage ? (
          <AccountsErrorState message={errorMessage} onRetry={onRetry} />
        ) : rows.length === 0 ? (
          <AccountsEmptyState message={emptyMessage} />
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {rows.map((txn) => (
              <div key={txn.id} className="flex flex-col gap-3 p-4 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#111111]">{txn.category}</p>
                    <p className="mt-0.5 text-[11px] text-[#6B7280]">
                      {formatLoanDate(txn.date)}
                    </p>
                  </div>
                  <p className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-[#111111]">
                    {INR_FORMATTER.format(txn.amount)}
                  </p>
                </div>

                <dl className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                  {!(isIncome || isExpense) ? (
                    <div>
                      <dt className="text-[11px] text-[#6B7280]">Type</dt>
                      <dd className="mt-0.5 font-medium text-[#111111]">
                        {txn.transactionType}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-[11px] text-[#6B7280]">Payment Method</dt>
                    <dd className="mt-0.5 text-[#111111]">{txn.paymentMethod}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#6B7280]">
                      {isIncome
                        ? 'Received Into'
                        : isExpense
                          ? 'Paid From'
                          : 'Account'}
                    </dt>
                    <dd className="mt-0.5 break-words text-[#111111]">
                      {formatTxnAccount(txn)}
                    </dd>
                  </div>
                </dl>

                <div className="flex justify-end border-t border-[#F3F4F6] pt-2.5">
                  <button
                    type="button"
                    onClick={() => onViewDetail(txn)}
                    className={ACCOUNTS_UI.rowBtn}
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    View
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className={`${ACCOUNTS_UI.table} ${minWidthClass}`}>
        <AccountsEqualColGroup columns={colSpan} />
        <thead>
          <tr className={ACCOUNTS_UI.tableHeadRow}>
            <th className={ACCOUNTS_UI.tableHeadCell}>Date</th>
            {isIncome || isExpense ? (
              <>
                <th className={ACCOUNTS_UI.tableHeadCell}>
                  {isIncome ? 'Income Category' : 'Expense Category'}
                </th>
                <th className={ACCOUNTS_UI.tableHeadCell}>Amount</th>
                <th className={ACCOUNTS_UI.tableHeadCell}>Payment Method</th>
                <th className={ACCOUNTS_UI.tableHeadCell}>
                  {isIncome ? 'Received Into' : 'Paid From'}
                </th>
              </>
            ) : (
              <>
                <th className={ACCOUNTS_UI.tableHeadCell}>Category</th>
                <th className={ACCOUNTS_UI.tableHeadCell}>Transaction Type</th>
                <th className={ACCOUNTS_UI.tableHeadCell}>Payment Method</th>
                <th className={ACCOUNTS_UI.tableHeadCell}>Account</th>
                <th className={ACCOUNTS_UI.tableHeadCell}>Amount</th>
              </>
            )}
            <th className={ACCOUNTS_UI.tableHeadCell}>Actions</th>
          </tr>
        </thead>
        <tbody className={ACCOUNTS_UI.tableBody}>
          {isLoading ? (
            <tr>
              <td colSpan={colSpan} className="p-0">
                <AccountsLoadingState message="Loading transactions..." />
              </td>
            </tr>
          ) : errorMessage ? (
            <tr>
              <td colSpan={colSpan} className="p-0">
                <AccountsErrorState message={errorMessage} onRetry={onRetry} />
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={colSpan} className="p-0">
                <AccountsEmptyState message={emptyMessage} />
              </td>
            </tr>
          ) : (
            rows.map((txn) => (
              <tr key={txn.id} className={ACCOUNTS_UI.tableBodyRow}>
                <td className={ACCOUNTS_UI.tableCell}>
                  {formatLoanDate(txn.date)}
                </td>
                {isIncome || isExpense ? (
                  <>
                    <td className={ACCOUNTS_UI.tableCellStrong}>
                      {txn.category}
                    </td>
                    <td className={ACCOUNTS_UI.tableCellAmount}>
                      {INR_FORMATTER.format(txn.amount)}
                    </td>
                    <td className={ACCOUNTS_UI.tableCell}>
                      {txn.paymentMethod}
                    </td>
                    <td className={ACCOUNTS_UI.tableCell}>
                      {formatTxnAccount(txn)}
                    </td>
                  </>
                ) : (
                  <>
                    <td className={ACCOUNTS_UI.tableCellStrong}>
                      {txn.category}
                    </td>
                    <td className={ACCOUNTS_UI.tableCellBadge}>
                      <span className="inline-flex max-w-full truncate items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
                        {txn.transactionType}
                      </span>
                    </td>
                    <td className={ACCOUNTS_UI.tableCell}>
                      {txn.paymentMethod}
                    </td>
                    <td className={ACCOUNTS_UI.tableCell}>
                      {formatTxnAccount(txn)}
                    </td>
                    <td className={ACCOUNTS_UI.tableCellAmount}>
                      {INR_FORMATTER.format(txn.amount)}
                    </td>
                  </>
                )}
                <td className={ACCOUNTS_UI.tableCellActions}>
                  <div className="flex items-center justify-center">
                    <button
                      type="button"
                      onClick={() => onViewDetail(txn)}
                      className={ACCOUNTS_UI.rowBtn}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      View
                    </button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
    </>
  )
}
