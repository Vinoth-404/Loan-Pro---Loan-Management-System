import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Plus,
  Search,
  X,
} from 'lucide-react'
import {
  CashMovementModal,
  ExpenseFormModal,
  IncomeFormModal,
  NewAccountModal,
  TransactionDetailModal,
  TransferMoneyModal,
} from '../components/accounts/AccountActionModals'
import { ACCOUNTS_UI } from '../components/accounts/accountsUiTokens'
import {
  AccountsEmptyState,
  AccountsEqualColGroup,
  AccountsErrorState,
  AccountsLoadingState,
  AccountsMetricCard,
  AccountsPageShell,
  AccountsPagination,
  AccountsTransactionTable,
} from '../components/accounts/AccountsShared'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import {
  createFinancialAccount,
  depositToAccount,
  getAccountsOverview,
  getAccountTransactions,
  getCashAndBank,
  getProfitLossReport,
  recordAccountExpense,
  recordAccountIncome,
  transferBetweenAccounts,
  withdrawFromAccount,
} from '../services/accountService'
import { INR_FORMATTER } from '../utils/loanFormat'
import { getPortalBasePath, hasUserPermission } from '../utils/portalPaths'

const SECTION_TITLES = {
  transactions: 'Transactions',
  income: 'Income',
  expenses: 'Expenses',
  'cash-bank': 'Cash & Bank',
  'profit-loss': 'Profit & Loss Report',
}

const TRANSACTION_TYPE_OPTIONS = [
  'Income',
  'Expense',
  'Principal Repayment',
  'Loan Disbursement',
  'Deposit',
  'Withdrawal',
  'Transfer',
]

function ProfitLossBreakdownCard({ title, items, emptyMessage }) {
  return (
    <section className={ACCOUNTS_UI.sectionCard}>
      <div className={ACCOUNTS_UI.sectionCardHeader}>
        <h2 className="text-sm font-semibold text-[#111111]">{title}</h2>
      </div>
      <div className="overflow-x-auto">
        <table className={ACCOUNTS_UI.table}>
          <AccountsEqualColGroup columns={2} />
          <thead>
            <tr className={ACCOUNTS_UI.tableHeadRow}>
              <th className={ACCOUNTS_UI.tableHeadCell}>Category</th>
              <th className={ACCOUNTS_UI.tableHeadCell}>Amount</th>
            </tr>
          </thead>
          {items.length > 0 ? (
            <tbody className={ACCOUNTS_UI.tableBody}>
              {items.map((item) => (
                <tr key={item.category} className={ACCOUNTS_UI.tableBodyRow}>
                  <td className={ACCOUNTS_UI.tableCellStrong}>
                    {item.category}
                  </td>
                  <td className={ACCOUNTS_UI.tableCellAmount}>
                    {INR_FORMATTER.format(item.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          ) : null}
        </table>
      </div>
      {items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <AccountsEmptyState message={emptyMessage} />
        </div>
      ) : null}
    </section>
  )
}

export default function AccountsPage({ sectionOverride = null }) {
  const { user } = useAuth()
  const basePath = getPortalBasePath(user?.role)
  const canCreateAccounts =
    user?.role === 'Admin' || hasUserPermission(user, 'accounts.create')
  const { section } = useParams()
  const resolved = sectionOverride || section
  const activeSection = SECTION_TITLES[resolved] ? resolved : 'transactions'
  const pageTitle = SECTION_TITLES[activeSection]

  const [refreshTick, setRefreshTick] = useState(0)
  const [accounts, setAccounts] = useState([])
  const [metadata, setMetadata] = useState({
    paymentMethods: [],
    accounts: [],
    incomeCategories: [],
    expenseCategories: [],
  })

  // Shared transaction list state
  const [rows, setRows] = useState([])
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  })
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // P&L state
  const [plData, setPlData] = useState(null)

  // Filters
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [accountFilter, setAccountFilter] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)

  // Modals & banners
  const [actionBanner, setActionBanner] = useState(null)
  const [incomeModalSeq, setIncomeModalSeq] = useState({ open: false, seq: 0 })
  const [expenseModalSeq, setExpenseModalSeq] = useState({
    open: false,
    seq: 0,
  })
  const [transferModalSeq, setTransferModalSeq] = useState({
    open: false,
    seq: 0,
  })
  const [movementModal, setMovementModal] = useState({
    open: false,
    mode: 'deposit',
    seq: 0,
  })
  const [newAccModalSeq, setNewAccModalSeq] = useState({ open: false, seq: 0 })
  const [detailTxn, setDetailTxn] = useState(null)

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 200)
    return () => clearTimeout(t)
  }, [searchInput])

  // Reset section-specific filters cleanly when switching sidebar sub-routes
  useEffect(() => {
    Promise.resolve().then(() => {
      setSearchInput('')
      setDebouncedSearch('')
      setTypeFilter('all')
      setCategoryFilter('all')
      setAccountFilter('all')
      setDateFrom('')
      setDateTo('')
      setPage(1)
    })
  }, [activeSection])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (active) {
          setIsLoading(true)
          setLoadError('')
        }

        if (activeSection === 'cash-bank') {
          return getCashAndBank(
            {
              accountId: accountFilter === 'all' ? '' : accountFilter,
              page,
              limit: 15,
            },
            controller.signal,
          ).then((data) => {
            if (!active) return
            setAccounts(data.accounts || [])
            if (data.metadata) setMetadata(data.metadata)
            setRows(data.items || [])
            setPagination(
              data.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 },
            )
          })
        }

        if (activeSection === 'profit-loss') {
          return Promise.all([
            getProfitLossReport({ dateFrom, dateTo }, controller.signal),
            getAccountsOverview(controller.signal),
          ]).then(([report, overview]) => {
            if (!active) return
            setPlData(report)
            if (overview.metadata) setMetadata(overview.metadata)
          })
        }

        const fixedType =
          activeSection === 'income'
            ? 'Income'
            : activeSection === 'expenses'
              ? 'Expense'
              : typeFilter

        return getAccountTransactions(
          {
            search: debouncedSearch,
            type: fixedType,
            category: categoryFilter,
            dateFrom,
            dateTo,
            page,
            limit: 15,
          },
          controller.signal,
        ).then((data) => {
          if (!active) return
          if (data.metadata) {
            setMetadata(data.metadata)
            setAccounts(data.metadata.accounts || [])
          }
          setRows(data.items || [])
          setPagination(
            data.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 },
          )
        })
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setLoadError(
            extractApiError(
              error,
              'Unable to load accounts data. Please try again.',
            ),
          )
          setRows([])
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [
    activeSection,
    debouncedSearch,
    typeFilter,
    categoryFilter,
    accountFilter,
    dateFrom,
    dateTo,
    page,
    refreshTick,
  ])

  const onActionSuccess = (title, response) => {
    setActionBanner({
      tone: 'info',
      title,
      message: response?.message || title,
    })
    setRefreshTick((t) => t + 1)
  }

  const retryLoad = () => setRefreshTick((t) => t + 1)

  const effectiveAccounts = accounts.length ? accounts : metadata.accounts || []
  const isListSection =
    activeSection === 'transactions' ||
    activeSection === 'income' ||
    activeSection === 'expenses'

  const hasFilters =
    Boolean(searchInput) ||
    typeFilter !== 'all' ||
    categoryFilter !== 'all' ||
    accountFilter !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo)

  const clearFilters = () => {
    setSearchInput('')
    setDebouncedSearch('')
    setTypeFilter('all')
    setCategoryFilter('all')
    setAccountFilter('all')
    setDateFrom('')
    setDateTo('')
    setPage(1)
  }

  const pageActions = (
    <>
      {canCreateAccounts &&
      (activeSection === 'transactions' || activeSection === 'income') ? (
        <button
          type="button"
          onClick={() =>
            setIncomeModalSeq((p) => ({ open: true, seq: p.seq + 1 }))
          }
          className={ACCOUNTS_UI.pageBtnPrimary}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Income
        </button>
      ) : null}

      {canCreateAccounts &&
      (activeSection === 'transactions' || activeSection === 'expenses') ? (
        <button
          type="button"
          onClick={() =>
            setExpenseModalSeq((p) => ({ open: true, seq: p.seq + 1 }))
          }
          className={
            activeSection === 'expenses'
              ? ACCOUNTS_UI.pageBtnPrimary
              : ACCOUNTS_UI.pageBtnSecondary
          }
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Expense
        </button>
      ) : null}

      {canCreateAccounts && activeSection === 'transactions' ? (
        <button
          type="button"
          onClick={() =>
            setTransferModalSeq((p) => ({ open: true, seq: p.seq + 1 }))
          }
          className={ACCOUNTS_UI.pageBtnSecondary}
        >
          <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
          Transfer Money
        </button>
      ) : null}

      {canCreateAccounts && activeSection === 'cash-bank' ? (
        <>
          <button
            type="button"
            onClick={() =>
              setMovementModal((p) => ({
                open: true,
                mode: 'deposit',
                seq: p.seq + 1,
              }))
            }
            className={ACCOUNTS_UI.pageBtnPrimary}
          >
            <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
            Deposit
          </button>
          <button
            type="button"
            onClick={() =>
              setMovementModal((p) => ({
                open: true,
                mode: 'withdraw',
                seq: p.seq + 1,
              }))
            }
            className={ACCOUNTS_UI.pageBtnSecondary}
          >
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            Withdraw
          </button>
          <button
            type="button"
            onClick={() =>
              setTransferModalSeq((p) => ({ open: true, seq: p.seq + 1 }))
            }
            className={ACCOUNTS_UI.pageBtnSecondary}
          >
            <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
            Transfer Money
          </button>
          <button
            type="button"
            onClick={() =>
              setNewAccModalSeq((p) => ({ open: true, seq: p.seq + 1 }))
            }
            className={ACCOUNTS_UI.pageBtnSecondary}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Account
          </button>
        </>
      ) : null}

      {activeSection === 'profit-loss' ? (
        <Link
          to={`${basePath}/accounts/transactions`}
          className={ACCOUNTS_UI.pageBtnSecondary}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Transactions
        </Link>
      ) : null}
    </>
  )

  const pageFilterBar = isListSection ? (
    <>
      <div className="relative w-full min-w-[200px] sm:flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
          aria-hidden="true"
        />
        <input
          id="accounts-search-input"
          type="search"
          aria-label="Search transactions"
          placeholder="Search..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className={ACCOUNTS_UI.filterSearch}
        />
        {searchInput ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setSearchInput('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111111]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        {activeSection === 'transactions' ? (
          <select
            aria-label="Filter by transaction type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value)
              setPage(1)
            }}
            className={ACCOUNTS_UI.filterControl}
          >
            <option value="all">All Types</option>
            {TRANSACTION_TYPE_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        ) : null}

        {activeSection === 'income' ? (
          <select
            aria-label="Filter by income category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value)
              setPage(1)
            }}
            className={ACCOUNTS_UI.filterControl}
          >
            <option value="all">All Income Categories</option>
            {(metadata.incomeCategories || []).map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        ) : null}

        {activeSection === 'expenses' ? (
          <select
            aria-label="Filter by expense category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value)
              setPage(1)
            }}
            className={ACCOUNTS_UI.filterControl}
          >
            <option value="all">All Expense Categories</option>
            {(metadata.expenseCategories || []).map((cat) => (
              <option key={cat.name} value={cat.name}>
                {cat.name}
              </option>
            ))}
          </select>
        ) : null}

        <input
          type="date"
          aria-label="From date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value)
            setPage(1)
          }}
          className={ACCOUNTS_UI.filterDate}
        />
        <input
          type="date"
          aria-label="To date"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value)
            setPage(1)
          }}
          className={ACCOUNTS_UI.filterDate}
        />

        {hasFilters ? (
          <button
            type="button"
            onClick={clearFilters}
            className={ACCOUNTS_UI.filterReset}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>
        ) : null}
      </div>
    </>
  ) : activeSection === 'profit-loss' ? (
    <>
      <input
        type="date"
        aria-label="Report from date"
        value={dateFrom}
        onChange={(e) => setDateFrom(e.target.value)}
        className={ACCOUNTS_UI.filterDate}
      />
      <input
        type="date"
        aria-label="Report to date"
        value={dateTo}
        onChange={(e) => setDateTo(e.target.value)}
        className={ACCOUNTS_UI.filterDate}
      />
      {(dateFrom || dateTo) && (
        <button
          type="button"
          onClick={clearFilters}
          className={ACCOUNTS_UI.filterReset}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          Reset
        </button>
      )}
    </>
  ) : null

  return (
    <>
      <AccountsPageShell
        title={pageTitle}
        actions={pageActions}
        banner={actionBanner}
        filterBar={pageFilterBar}
      >
        {isListSection ? (
          <section className={ACCOUNTS_UI.sectionCard}>
            <AccountsTransactionTable
              variant={activeSection}
              rows={rows}
              isLoading={isLoading}
              errorMessage={loadError}
              emptyMessage="No matching transactions found."
              onRetry={retryLoad}
              onViewDetail={setDetailTxn}
            />

            {!loadError ? (
              <AccountsPagination
                pagination={pagination}
                onPageChange={setPage}
              />
            ) : null}
          </section>
        ) : null}

        {activeSection === 'cash-bank' ? (
          <>
            {effectiveAccounts.length > 0 ? (
              <section
                aria-label="Account balances"
                className={ACCOUNTS_UI.cardGridThree}
              >
                {effectiveAccounts.map((acc) => (
                  <AccountsMetricCard
                    key={acc.id}
                    label={acc.accountName}
                    value={acc.currentBalance}
                    badge={acc.accountType}
                  />
                ))}
              </section>
            ) : null}

            <section className={ACCOUNTS_UI.sectionCard}>
              <div className={ACCOUNTS_UI.sectionCardHeader}>
                <h2 className="text-sm font-semibold text-[#111111]">
                  Account Movements
                </h2>
                <select
                  aria-label="Filter by account"
                  value={accountFilter}
                  onChange={(e) => {
                    setAccountFilter(e.target.value)
                    setPage(1)
                  }}
                  className={ACCOUNTS_UI.filterControl}
                >
                  <option value="all">All Accounts</option>
                  {effectiveAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.accountName}
                    </option>
                  ))}
                </select>
              </div>
              <AccountsTransactionTable
                variant="cash-bank"
                rows={rows}
                isLoading={isLoading}
                errorMessage={loadError}
                emptyMessage="No account movements recorded yet."
                onRetry={retryLoad}
                onViewDetail={setDetailTxn}
              />
              {!loadError ? (
                <AccountsPagination
                  pagination={pagination}
                  onPageChange={setPage}
                />
              ) : null}
            </section>
          </>
        ) : null}

        {activeSection === 'profit-loss' ? (
          isLoading ? (
            <section className={ACCOUNTS_UI.sectionCard}>
              <AccountsLoadingState message="Loading Profit & Loss..." />
            </section>
          ) : loadError ? (
            <section className={ACCOUNTS_UI.sectionCard}>
              <AccountsErrorState message={loadError} onRetry={retryLoad} />
            </section>
          ) : plData ? (
            <>
              <div className={ACCOUNTS_UI.cardGridSummary}>
                <AccountsMetricCard
                  label="Total Income"
                  value={plData.totalIncome}
                />
                <AccountsMetricCard
                  label="Total Expenses"
                  value={plData.totalExpenses}
                />
                <AccountsMetricCard
                  label={plData.netProfit >= 0 ? 'Net Profit' : 'Net Loss'}
                  value={plData.netProfit}
                />
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <ProfitLossBreakdownCard
                  title="Income"
                  items={plData.incomeBreakdown}
                  emptyMessage="No income recorded."
                />
                <ProfitLossBreakdownCard
                  title="Expenses"
                  items={plData.expenseBreakdown}
                  emptyMessage="No expenses recorded."
                />
              </div>
            </>
          ) : null
        ) : null}
      </AccountsPageShell>

      {incomeModalSeq.open ? (
        <IncomeFormModal
          key={incomeModalSeq.seq}
          isOpen
          incomeCategories={metadata.incomeCategories || []}
          paymentMethods={metadata.paymentMethods || []}
          accounts={effectiveAccounts}
          onClose={() => setIncomeModalSeq((p) => ({ ...p, open: false }))}
          onSave={async (payload) => {
            const res = await recordAccountIncome(payload)
            onActionSuccess('Income Recorded', res)
          }}
        />
      ) : null}

      {expenseModalSeq.open ? (
        <ExpenseFormModal
          key={expenseModalSeq.seq}
          isOpen
          expenseCategories={metadata.expenseCategories || []}
          paymentMethods={metadata.paymentMethods || []}
          accounts={effectiveAccounts}
          onClose={() => setExpenseModalSeq((p) => ({ ...p, open: false }))}
          onSave={async (payload) => {
            const res = await recordAccountExpense(payload)
            onActionSuccess('Expense Recorded', res)
          }}
        />
      ) : null}

      {transferModalSeq.open ? (
        <TransferMoneyModal
          key={transferModalSeq.seq}
          isOpen
          accounts={effectiveAccounts}
          onClose={() => setTransferModalSeq((p) => ({ ...p, open: false }))}
          onSave={async (payload) => {
            const res = await transferBetweenAccounts(payload)
            onActionSuccess('Money Transferred', res)
          }}
        />
      ) : null}

      {movementModal.open ? (
        <CashMovementModal
          key={movementModal.seq}
          isOpen
          mode={movementModal.mode}
          accounts={effectiveAccounts}
          onClose={() => setMovementModal((p) => ({ ...p, open: false }))}
          onSave={async (payload) => {
            const res =
              movementModal.mode === 'deposit'
                ? await depositToAccount(payload)
                : await withdrawFromAccount(payload)
            onActionSuccess(
              movementModal.mode === 'deposit'
                ? 'Deposit Recorded'
                : 'Withdrawal Recorded',
              res,
            )
          }}
        />
      ) : null}

      {newAccModalSeq.open ? (
        <NewAccountModal
          key={newAccModalSeq.seq}
          isOpen
          onClose={() => setNewAccModalSeq((p) => ({ ...p, open: false }))}
          onSave={async (payload) => {
            const res = await createFinancialAccount(payload)
            onActionSuccess('Account Created', res)
          }}
        />
      ) : null}

      <TransactionDetailModal
        transaction={detailTxn}
        onClose={() => setDetailTxn(null)}
      />
    </>
  )
}
