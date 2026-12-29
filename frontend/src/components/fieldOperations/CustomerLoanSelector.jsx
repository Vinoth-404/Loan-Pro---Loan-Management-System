import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { listCustomers } from '../../services/customerService'
import { listLoans } from '../../services/loanService'
import { extractApiError } from '../../services/api'
import { INR_FORMATTER } from '../../utils/loanFormat'
import { APP_UI } from '../ui/layoutTokens'

export default function CustomerLoanSelector({
  canViewCustomers = false,
  canViewLoans = false,
  customerId = '',
  loanId = '',
  activeLoansOnly = false,
  requireLoan = false,
  onSelectCustomer,
  onSelectLoan,
}) {
  const [customerSearch, setCustomerSearch] = useState('')
  const [debouncedCustomerSearch, setDebouncedCustomerSearch] = useState('')
  const [customerPage, setCustomerPage] = useState(1)
  const [customerList, setCustomerList] = useState([])
  const [customerPagination, setCustomerPagination] = useState({ page: 1, totalPages: 1, total: 0 })
  const [loadingCustomers, setLoadingCustomers] = useState(false)
  const [customerLoadError, setCustomerLoadError] = useState('')

  const [loanSearch, setLoanSearch] = useState('')
  const [debouncedLoanSearch, setDebouncedLoanSearch] = useState('')
  const [loanPage, setLoanPage] = useState(1)
  const [loanList, setLoanList] = useState([])
  const [loanPagination, setLoanPagination] = useState({ page: 1, totalPages: 1, total: 0 })
  const [loadingLoans, setLoadingLoans] = useState(false)
  const [loanLoadError, setLoanLoadError] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedCustomerSearch(customerSearch.trim())
      setCustomerPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [customerSearch])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedLoanSearch(loanSearch.trim())
      setLoanPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [loanSearch])

  useEffect(() => {
    if (!canViewCustomers) return undefined
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (!active) return null
        setLoadingCustomers(true)
        setCustomerLoadError('')
        return listCustomers(
          {
            search: debouncedCustomerSearch || undefined,
            page: customerPage,
            limit: 25,
          },
          controller.signal
        )
      })
      .then((res) => {
        if (!active || !res) return
        setCustomerList(res.items || [])
        setCustomerPagination(res.pagination || { page: 1, totalPages: 1, total: 0 })
      })
      .catch((err) => {
        if (active && err?.name !== 'CanceledError' && err?.name !== 'AbortError') {
          setCustomerLoadError(extractApiError(err, 'Failed to search customers.'))
        }
      })
      .finally(() => {
        if (active) setLoadingCustomers(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [canViewCustomers, debouncedCustomerSearch, customerPage])

  useEffect(() => {
    if (!canViewLoans || !customerId) return undefined
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (!active) return null
        setLoadingLoans(true)
        setLoanLoadError('')
        return listLoans(
          {
            customerId: Number(customerId),
            search: debouncedLoanSearch || undefined,
            status: activeLoansOnly ? 'Active' : undefined,
            page: loanPage,
            limit: 25,
          },
          controller.signal
        )
      })
      .then((res) => {
        if (!active || !res) return
        setLoanList(res.items || [])
        setLoanPagination(res.pagination || { page: 1, totalPages: 1, total: 0 })
      })
      .catch((err) => {
        if (active && err?.name !== 'CanceledError' && err?.name !== 'AbortError') {
          setLoanLoadError(extractApiError(err, 'Failed to load customer loans.'))
        }
      })
      .finally(() => {
        if (active) setLoadingLoans(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [canViewLoans, customerId, debouncedLoanSearch, activeLoansOnly, loanPage])

  const visibleLoanList = customerId ? loanList : []

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <label className="mb-1.5 block text-xs font-medium text-[#111111]">
          Customer *
        </label>
        {!canViewCustomers ? (
          <p className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 text-xs text-[#6B7280]">
            Customer listing requires <span className="font-mono">customers.view</span> permission.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Search customer name, mobile or code"
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white pl-8 pr-3 text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
              />
            </div>
            <select
              required
              value={customerId}
              disabled={loadingCustomers}
              onChange={(e) => {
                const chosen =
                  customerList.find((c) => String(c.id) === String(e.target.value)) || null
                onSelectCustomer?.(e.target.value, chosen)
                setLoanSearch('')
                setLoanPage(1)
              }}
              className={APP_UI.filterControl + ' sm:w-full'}
            >
              <option value="">
                {loadingCustomers
                  ? 'Searching customers...'
                  : customerList.length === 0
                    ? 'No matching customers'
                    : 'Select customer'}
              </option>
              {customerList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} {c.mobileNumber ? `(${c.mobileNumber})` : ''}
                </option>
              ))}
            </select>
            {customerLoadError ? (
              <p className="text-[11px] text-[#111111]">{customerLoadError}</p>
            ) : customerPagination.totalPages > 1 ? (
              <div className="flex items-center justify-between text-[11px] text-[#6B7280]">
                <span>
                  Page {customerPagination.page}/{customerPagination.totalPages} ({customerPagination.total} total)
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={customerPage <= 1 || loadingCustomers}
                    onClick={() => setCustomerPage((p) => Math.max(1, p - 1))}
                    className="rounded border border-[#E5E7EB] px-2 py-0.5 text-[11px] text-[#111111] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={customerPage >= customerPagination.totalPages || loadingCustomers}
                    onClick={() => setCustomerPage((p) => p + 1)}
                    className="rounded border border-[#E5E7EB] px-2 py-0.5 text-[11px] text-[#111111] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-medium text-[#111111]">
          {activeLoansOnly ? 'Active Loan' : 'Assigned Loan'}{' '}
          {requireLoan ? '*' : '(Optional)'}
        </label>
        {!canViewLoans ? (
          <p className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 text-xs text-[#6B7280]">
            Loan listing requires <span className="font-mono">loans.view</span> permission.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]"
                aria-hidden="true"
              />
              <input
                type="search"
                disabled={!customerId}
                value={loanSearch}
                onChange={(e) => setLoanSearch(e.target.value)}
                placeholder="Search loan code"
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white pl-8 pr-3 text-xs text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB]"
              />
            </div>
            <select
              required={requireLoan}
              value={loanId}
              disabled={!customerId || loadingLoans}
              onChange={(e) => {
                const chosen =
                  visibleLoanList.find((l) => String(l.id) === String(e.target.value)) || null
                onSelectLoan?.(e.target.value, chosen)
              }}
              className={APP_UI.filterControl + ' sm:w-full'}
            >
              <option value="">
                {!customerId
                  ? 'Select a customer first'
                  : loadingLoans
                    ? 'Loading loans...'
                    : requireLoan
                      ? 'Select active loan'
                      : 'Customer-level visit'}
              </option>
              {visibleLoanList.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.loanCode} · {l.status} · Bal {INR_FORMATTER.format(l.outstandingAmount || 0)}
                </option>
              ))}
            </select>
            {loanLoadError ? (
              <p className="text-[11px] text-[#111111]">{loanLoadError}</p>
            ) : loanPagination.totalPages > 1 ? (
              <div className="flex items-center justify-between text-[11px] text-[#6B7280]">
                <span>
                  Page {loanPagination.page}/{loanPagination.totalPages}
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={loanPage <= 1 || loadingLoans}
                    onClick={() => setLoanPage((p) => Math.max(1, p - 1))}
                    className="rounded border border-[#E5E7EB] px-2 py-0.5 text-[11px] text-[#111111] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={loanPage >= loanPagination.totalPages || loadingLoans}
                    onClick={() => setLoanPage((p) => p + 1)}
                    className="rounded border border-[#E5E7EB] px-2 py-0.5 text-[11px] text-[#111111] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}
