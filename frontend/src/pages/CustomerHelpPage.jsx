import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Building2,
  LifeBuoy,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Send,
  UserCheck,
  X,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import {
  AppEmptyState,
  AppErrorState,
  AppLoadingState,
} from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useCustomerPortalBundle } from '../hooks/useCustomerPortalBundle'
import { useSettings } from '../hooks/useSettings'
import { extractApiError } from '../services/api'
import {
  createSupportRequest,
  getSupportRequests,
} from '../services/supportService'
import { extractCustomerCollectorContacts } from '../utils/customerPortalData'
import { formatLoanDateTime } from '../utils/loanFormat'

const DEFAULT_CATEGORIES = [
  'Payment Issue',
  'Loan Information',
  'EMI / Repayment Issue',
  'Receipt Request',
  'Profile / KYC Issue',
  'Other',
]

function getTicketStatusClass(status) {
  if (status === 'Open') return 'border border-[#111111] bg-white font-semibold text-[#111111]'
  if (status === 'In Progress') return 'border border-[#E5E7EB] bg-[#FAFAFA] font-medium text-[#111111]'
  if (status === 'Resolved') return 'bg-[#111111] text-white'
  return 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
}

export default function CustomerHelpPage() {
  const { companyProfile } = useSettings()
  const {
    bundle,
    isLoading: bundleLoading,
    refresh: refreshBundle,
  } = useCustomerPortalBundle('Unable to load support contacts.')

  const [ticketsData, setTicketsData] = useState(null)
  const [ticketsLoading, setTicketsLoading] = useState(false)
  const [ticketsInitialLoaded, setTicketsInitialLoaded] = useState(false)
  const [ticketsError, setTicketsError] = useState('')
  const [banner, setBanner] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [category, setCategory] = useState('Payment Issue')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const loadTickets = useCallback(() => setRefreshTick((t) => t + 1), [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    getSupportRequests({}, controller.signal)
      .then((res) => {
        if (!active) return
        setTicketsData(res)
        setTicketsError('')
      })
      .catch((err) => {
        if (active && err.name !== 'CanceledError' && err.name !== 'AbortError') {
          setTicketsError(extractApiError(err, 'Unable to load your support requests.'))
        }
      })
      .finally(() => {
        if (active) {
          setTicketsInitialLoaded(true)
          setTicketsLoading(false)
        }
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [refreshTick])

  const collectorContacts = useMemo(() => {
    if (!bundle) return []
    return extractCustomerCollectorContacts(
      bundle.profileData,
      bundle.loanDetailsList,
    )
  }, [bundle])

  const categories = ticketsData?.categories || DEFAULT_CATEGORIES
  const tickets = ticketsData?.items || []

  const handleSubmitTicket = async (e) => {
    e.preventDefault()
    if (isSubmitting) return
    setIsSubmitting(true)
    setBanner(null)
    try {
      const res = await createSupportRequest({
        category,
        subject,
        description,
      })
      setIsModalOpen(false)
      setSubject('')
      setDescription('')
      setBanner({
        tone: 'info',
        title: 'Support Request Submitted',
        message: res.message,
      })
      loadTickets()
    } catch (err) {
      setBanner({
        tone: 'error',
        title: 'Submission Failed',
        message: extractApiError(err, 'Unable to submit support request.'),
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AdminLayout title="Support">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Support Center</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setBanner(null)
                setIsModalOpen(true)
              }}
              className={APP_UI.btnPrimary}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Support Request
            </button>
            <button
              type="button"
              onClick={() => {
                refreshBundle()
                loadTickets()
              }}
              disabled={ticketsLoading || bundleLoading}
              className={APP_UI.btnSecondary}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  ticketsLoading || bundleLoading ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>
        </div>

        {banner ? (
          <StatusBanner
            tone={banner.tone}
            title={banner.title}
            message={banner.message}
          />
        ) : null}

        {/* Contact Details */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className={APP_UI.detailSectionCard}>
            <div className={APP_UI.detailSectionHeader}>
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-[#111111]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#111111]">
                  Company Support Contact
                </h3>
              </div>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                  Company Name
                </p>
                <p className="mt-1 text-sm font-semibold text-[#111111]">
                  {companyProfile?.companyName || 'Loan Pro Management'}
                </p>
              </div>
              <div className="flex items-start gap-2.5 text-[#4B5563]">
                <Phone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6B7280]" aria-hidden="true" />
                <span>{companyProfile?.mobileNumber || 'Contact branch office'}</span>
              </div>
              <div className="flex items-start gap-2.5 text-[#4B5563]">
                <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6B7280]" aria-hidden="true" />
                <span>{companyProfile?.email || 'Support email not listed'}</span>
              </div>
              <div className="flex items-start gap-2.5 text-[#4B5563]">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6B7280]" aria-hidden="true" />
                <span>{companyProfile?.address || 'Branch address not listed'}</span>
              </div>
            </div>
          </section>

          <section className={APP_UI.detailSectionCard}>
            <div className={APP_UI.detailSectionHeader}>
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#111111]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#111111]">
                  Assigned Collector Contact
                </h3>
              </div>
            </div>

            {bundleLoading && !bundle ? (
              <AppLoadingState message="Loading collector contact..." />
            ) : collectorContacts.length === 0 ? (
              <p className="mt-4 text-xs text-[#6B7280]">
                No collector is currently assigned to your active loans.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {collectorContacts.map((col) => (
                  <div
                    key={`${col.name}-${col.mobileNumber}`}
                    className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3 text-xs"
                  >
                    <p className="font-semibold text-[#111111]">{col.name}</p>
                    <p className="mt-1 text-[#4B5563]">
                      Mobile: {col.mobileNumber || 'Not listed'}
                    </p>
                    {col.loanCodes.length > 0 ? (
                      <p className="mt-1 text-[11px] text-[#6B7280]">
                        Loans: {col.loanCodes.join(', ')}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Customer Support Requests List */}
        <section className={APP_UI.sectionCard}>
          <div className={APP_UI.sectionCardHeader}>
            <div className="flex items-center gap-2">
              <LifeBuoy className="h-4 w-4 text-[#111111]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#111111]">
                My Support Requests
              </h3>
            </div>
            <span className="text-xs text-[#6B7280]">
              {tickets.length} request(s)
            </span>
          </div>

          {!ticketsInitialLoaded || ticketsLoading ? (
            <AppLoadingState message="Loading your support requests..." />
          ) : ticketsError ? (
            <AppErrorState message={ticketsError} onRetry={loadTickets} />
          ) : tickets.length === 0 ? (
            <AppEmptyState
              icon={LifeBuoy}
              message="You have not submitted any support requests yet."
            />
          ) : (
            <div className="divide-y divide-[#E5E7EB]">
              {tickets.map((ticket) => (
                <article key={ticket.id} className="space-y-2 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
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
                    <span className="text-[11px] text-[#6B7280]">
                      {formatLoanDateTime(ticket.createdAt)}
                    </span>
                  </div>

                  <h4 className="text-sm font-semibold text-[#111111]">
                    {ticket.subject}
                  </h4>
                  <p className="text-xs text-[#4B5563] whitespace-pre-line">
                    {ticket.description}
                  </p>

                  {ticket.staffResponse ? (
                    <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3 text-xs">
                      <p className="font-semibold text-[#111111]">
                        Response from {ticket.respondedByName || 'Support Team'}
                      </p>
                      <p className="mt-1 text-[#4B5563] whitespace-pre-line">
                        {ticket.staffResponse}
                      </p>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Submit Support Request Modal */}
        {isModalOpen ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-support-ticket-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          >
            <div className="w-full max-w-lg rounded-xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
                <h3
                  id="new-support-ticket-title"
                  className="text-sm font-semibold text-[#111111]"
                >
                  Submit Support Request
                </h3>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  aria-label="Close modal"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#4B5563] hover:text-[#111111]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSubmitTicket} className={APP_UI.modalFormCompact}>
                <div>
                  <label htmlFor="support-category" className={APP_UI.modalLabel}>
                    Category
                  </label>
                  <select
                    id="support-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className={APP_UI.modalInput}
                  >
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="support-subject" className={APP_UI.modalLabel}>
                    Subject
                  </label>
                  <input
                    id="support-subject"
                    type="text"
                    required
                    minLength={3}
                    maxLength={180}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Brief summary of your question or issue"
                    className={APP_UI.modalInput}
                  />
                </div>

                <div>
                  <label htmlFor="support-description" className={APP_UI.modalLabel}>
                    Description
                  </label>
                  <textarea
                    id="support-description"
                    required
                    minLength={10}
                    maxLength={2000}
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Share loan number, receipt reference, or details so our team can help..."
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#111111] outline-none focus:border-[#111111]"
                  />
                </div>

                <div className={APP_UI.modalFooter}>
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className={APP_UI.btnSecondary}
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={isSubmitting} className={APP_UI.btnPrimary}>
                    {isSubmitting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Submit Request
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
