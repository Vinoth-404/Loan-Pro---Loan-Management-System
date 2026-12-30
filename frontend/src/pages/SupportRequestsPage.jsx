import { useCallback, useEffect, useState } from 'react'
import { LifeBuoy, Loader2, RefreshCw, Search, Send, X } from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { extractApiError } from '../services/api'
import {
  getSupportRequests,
  updateSupportRequest,
} from '../services/supportService'
import { formatLoanDateTime } from '../utils/loanFormat'

function getTicketStatusClass(status) {
  if (status === 'Open') return 'border border-[#111111] bg-white font-semibold text-[#111111]'
  if (status === 'In Progress') return 'border border-[#E5E7EB] bg-[#FAFAFA] font-medium text-[#111111]'
  if (status === 'Resolved') return 'bg-[#111111] text-white'
  return 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
}

export default function SupportRequestsPage() {
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [initialLoaded, setInitialLoaded] = useState(false)
  const [data, setData] = useState(null)
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [banner, setBanner] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const [activeTicket, setActiveTicket] = useState(null)
  const [nextStatus, setNextStatus] = useState('In Progress')
  const [staffResponse, setStaffResponse] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(searchInput.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const refresh = useCallback(() => setRefreshTick((t) => t + 1), [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    getSupportRequests(
      {
        status: statusFilter,
        category: categoryFilter,
        search: searchQuery,
      },
      controller.signal,
    )
      .then((res) => {
        if (!active) return
        setData(res)
        setErrorMessage('')
      })
      .catch((err) => {
        if (active && err.name !== 'CanceledError' && err.name !== 'AbortError') {
          setErrorMessage(extractApiError(err, 'Unable to load customer support requests.'))
        }
      })
      .finally(() => {
        if (active) {
          setInitialLoaded(true)
          setIsLoading(false)
        }
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [statusFilter, categoryFilter, searchQuery, refreshTick])

  const items = data?.items || []
  const summary = data?.summary || {}
  const categories = data?.categories || []
  const statuses = data?.statuses || ['Open', 'In Progress', 'Resolved', 'Closed']
  const canRespond = Boolean(data?.actorPermissions?.canRespond)

  const openRespondModal = (ticket) => {
    setActiveTicket(ticket)
    setNextStatus(ticket.status === 'Open' ? 'In Progress' : ticket.status)
    setStaffResponse(ticket.staffResponse || '')
    setBanner(null)
  }

  const handleSaveResponse = async (e) => {
    e.preventDefault()
    if (!activeTicket || isSaving) return
    setIsSaving(true)
    setBanner(null)
    try {
      const res = await updateSupportRequest(activeTicket.id, {
        status: nextStatus,
        staffResponse,
      })
      setActiveTicket(null)
      setBanner({
        tone: 'info',
        title: 'Support Request Updated',
        message: res.message,
      })
      refresh()
    } catch (err) {
      setBanner({
        tone: 'error',
        title: 'Update Failed',
        message: extractApiError(err, 'Unable to update support request.'),
      })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <AdminLayout title="Customer Support">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Customer Support Requests</h2>
          <button
            type="button"
            onClick={refresh}
            disabled={isLoading}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        {banner ? (
          <StatusBanner
            tone={banner.tone}
            title={banner.title}
            message={banner.message}
          />
        ) : null}

        <section className={APP_UI.kpiGrid4}>
          {[
            { label: 'Total Requests', value: summary.totalCount ?? 0 },
            { label: 'Open', value: summary.openCount ?? 0 },
            { label: 'In Progress', value: summary.inProgressCount ?? 0 },
            { label: 'Resolved / Closed', value: (summary.resolvedCount ?? 0) + (summary.closedCount ?? 0) },
          ].map((stat) => (
            <article key={stat.label} className={APP_UI.metricCard}>
              <p className="text-xs font-medium text-[#6B7280]">{stat.label}</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-[#111111]">
                {stat.value}
              </p>
            </article>
          ))}
        </section>

        <section className={APP_UI.detailSectionCard}>
          <div className={APP_UI.filterBar}>
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search ticket, customer, subject..."
                className={APP_UI.filterSearch}
              />
            </div>

            <div className={APP_UI.filterGroup}>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by support status"
                className={APP_UI.filterSelectAuto}
              >
                <option value="all">All Statuses</option>
                {statuses.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filter by support category"
                className={APP_UI.filterSelectAuto}
              >
                <option value="all">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <section className={APP_UI.sectionCard}>
          {!initialLoaded || isLoading ? (
            <AppLoadingState message="Loading customer support requests..." />
          ) : errorMessage ? (
            <AppErrorState message={errorMessage} onRetry={refresh} />
          ) : items.length === 0 ? (
            <AppEmptyState
              icon={LifeBuoy}
              message="No customer support requests match your filters."
            />
          ) : (
            <div className="divide-y divide-[#E5E7EB]">
              {items.map((ticket) => (
                <article
                  key={ticket.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#111111]">
                        {ticket.ticketCode}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] ${getTicketStatusClass(
                          ticket.status,
                        )}`}
                      >
                        {ticket.status}
                      </span>
                      <span className="rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] text-[#4B5563]">
                        {ticket.category}
                      </span>
                    </div>

                    <h3 className="text-sm font-semibold text-[#111111]">
                      {ticket.subject}
                    </h3>
                    <p className="text-xs text-[#4B5563] whitespace-pre-line">
                      {ticket.description}
                    </p>
                    <p className="text-[11px] text-[#6B7280]">
                      Customer: <strong className="text-[#111111]">{ticket.customerName}</strong>{' '}
                      ({ticket.customerCode}) &middot; {ticket.customerMobile} &middot;{' '}
                      {formatLoanDateTime(ticket.createdAt)}
                    </p>

                    {ticket.staffResponse ? (
                      <div className="mt-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2.5 text-xs">
                        <p className="font-semibold text-[#111111]">
                          Staff Response{ticket.respondedByName ? ` · ${ticket.respondedByName}` : ''}
                        </p>
                        <p className="mt-0.5 text-[#4B5563] whitespace-pre-line">
                          {ticket.staffResponse}
                        </p>
                      </div>
                    ) : null}
                  </div>

                  {canRespond ? (
                    <div className="shrink-0">
                      <button
                        type="button"
                        onClick={() => openRespondModal(ticket)}
                        className={APP_UI.btnSecondary}
                      >
                        {ticket.staffResponse ? 'Update Response' : 'Respond'}
                      </button>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>

        {activeTicket ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-respond-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          >
            <div className="w-full max-w-lg rounded-xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
                <div>
                  <h3 id="support-respond-title" className="text-sm font-semibold text-[#111111]">
                    Respond to {activeTicket.ticketCode}
                  </h3>
                  <p className="text-xs text-[#6B7280]">
                    {activeTicket.customerName} ({activeTicket.category})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTicket(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#4B5563] hover:text-[#111111]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSaveResponse} className={APP_UI.modalFormCompact}>
                <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3 text-xs">
                  <p className="font-semibold text-[#111111]">{activeTicket.subject}</p>
                  <p className="mt-1 text-[#4B5563]">{activeTicket.description}</p>
                </div>

                <div>
                  <label htmlFor="staff-ticket-status" className={APP_UI.modalLabel}>
                    Status
                  </label>
                  <select
                    id="staff-ticket-status"
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value)}
                    className={APP_UI.modalInput}
                  >
                    {statuses.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="staff-ticket-response" className={APP_UI.modalLabel}>
                    Response Message
                  </label>
                  <textarea
                    id="staff-ticket-response"
                    rows={4}
                    value={staffResponse}
                    onChange={(e) => setStaffResponse(e.target.value)}
                    placeholder="Enter response or resolution details for the customer..."
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#111111] outline-none focus:border-[#111111]"
                  />
                </div>

                <div className={APP_UI.modalFooter}>
                  <button
                    type="button"
                    onClick={() => setActiveTicket(null)}
                    className={APP_UI.btnSecondary}
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={isSaving} className={APP_UI.btnPrimary}>
                    {isSaving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Save Update
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}
      </div>
    </AdminLayout>
  )
}
