import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  ClipboardPlus,
  Loader2,
  MapPin,
  Search,
} from 'lucide-react'
import {
  createFieldVisit,
  completeFieldVisitFollowUp,
  getFieldVisits,
} from '../../services/fieldOperationsService'
import { extractApiError } from '../../services/api'
import { formatLoanDate, INR_FORMATTER } from '../../utils/loanFormat'
import { getCollectorTodayYmd } from '../../utils/collectorPortalData'
import { AppEmptyState, AppErrorState, AppLoadingState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import ModalShell from '../ui/ModalShell'
import StatusBanner from '../ui/StatusBanner'
import CustomerLoanSelector from './CustomerLoanSelector'

const VISIT_OUTCOMES = [
  'Payment Collected',
  'Customer Unavailable',
  'Customer Not Responding',
  'Payment Promised',
  'Follow-up Required',
  'Other',
]

function formatKolkataDateTimeLocal(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const map = Object.create(null)
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value
  }
  const hour = map.hour === '24' ? '00' : map.hour
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`
}

function getOutcomeBadgeClass(outcome) {
  if (outcome === 'Payment Collected') {
    return 'bg-[#111111] text-white'
  }
  if (outcome === 'Payment Promised' || outcome === 'Follow-up Required') {
    return 'border border-[#111111] bg-white text-[#111111]'
  }
  return 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#374151]'
}

function buildCustomerAddressLabel(customer) {
  if (!customer) return '—'
  if (customer.fullAddress) return customer.fullAddress
  const parts = [
    customer.doorNumber || customer.door_number,
    customer.street,
    customer.areaVillage || customer.area_village,
    customer.city,
    customer.district,
    customer.state,
    customer.pinCode || customer.pin_code,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
  return parts.join(', ') || 'Address not on file'
}

export default function FieldVisitsTab({
  collectors = [],
  isAdminOrManager = false,
  canViewCustomers = false,
  canViewLoans = false,
  canCreate = false,
  refreshToken = 0,
  onStatsChange,
}) {
  const [items, setItems] = useState([])
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 })
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [banner, setBanner] = useState(null)

  // Filters
  const [search, setSearch] = useState('')
  const [outcomeFilter, setOutcomeFilter] = useState('all')
  const [collectorFilter, setCollectorFilter] = useState('all')
  const [pendingFollowUpOnly, setPendingFollowUpOnly] = useState(false)
  const [page, setPage] = useState(1)

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [selectedCustomer, setSelectedCustomer] = useState(null)
  const [loanId, setLoanId] = useState('')
  const [selectedLoan, setSelectedLoan] = useState(null)
  const [visitAt, setVisitAt] = useState(() => formatKolkataDateTimeLocal())
  const [outcome, setOutcome] = useState('Payment Collected')
  const [nextFollowUpDate, setNextFollowUpDate] = useState('')
  const [notes, setNotes] = useState('')
  const [locationConsented, setLocationConsented] = useState(false)
  const [latitude, setLatitude] = useState('')
  const [longitude, setLongitude] = useState('')
  const [locationAccuracyM, setLocationAccuracyM] = useState('')
  const [locationLabel, setLocationLabel] = useState('')
  const [capturingGps, setCapturingGps] = useState(false)
  const [gpsMessage, setGpsMessage] = useState('')
  const [updatingVisitId, setUpdatingVisitId] = useState(null)

  const todayYmd = getCollectorTodayYmd()

  const loadVisits = useCallback(
    async (signal) => {
      setIsLoading(true)
      setErrorMessage('')
      try {
        const res = await getFieldVisits(
          {
            search: search.trim() || undefined,
            outcome: outcomeFilter,
            collectorId: isAdminOrManager ? collectorFilter : undefined,
            pendingFollowUpOnly: pendingFollowUpOnly ? 'true' : undefined,
            page,
            limit: 12,
          },
          signal
        )
        if (!signal?.aborted) {
          setItems(res?.items || [])
          setPagination(res?.pagination || { page: 1, totalPages: 1, total: 0 })
        }
      } catch (err) {
        if (!signal?.aborted) {
          setErrorMessage(extractApiError(err, 'Failed to load field visits.'))
        }
      } finally {
        if (!signal?.aborted) setIsLoading(false)
      }
    },
    [search, outcomeFilter, collectorFilter, pendingFollowUpOnly, page, isAdminOrManager]
  )

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    Promise.resolve().then(() => {
      if (active) loadVisits(controller.signal)
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [loadVisits, refreshToken])

  const resetForm = () => {
    setFormError('')
    setCustomerId('')
    setSelectedCustomer(null)
    setLoanId('')
    setSelectedLoan(null)
    setVisitAt(formatKolkataDateTimeLocal())
    setOutcome('Payment Collected')
    setNextFollowUpDate('')
    setNotes('')
    setLocationConsented(false)
    setLatitude('')
    setLongitude('')
    setLocationAccuracyM('')
    setLocationLabel('')
    setGpsMessage('')
  }

  const handleOpenModal = () => {
    resetForm()
    setIsModalOpen(true)
  }

  const handleCaptureGps = () => {
    if (!locationConsented) {
      setGpsMessage('Confirm explicit location consent before capturing GPS coordinates.')
      return
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsMessage('Browser geolocation is unavailable on this device.')
      return
    }
    setCapturingGps(true)
    setGpsMessage('')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCapturingGps(false)
        setLatitude(String(Number(pos.coords.latitude.toFixed(6))))
        setLongitude(String(Number(pos.coords.longitude.toFixed(6))))
        if (pos.coords.accuracy) {
          setLocationAccuracyM(String(Math.round(pos.coords.accuracy)))
        }
        setGpsMessage('Location captured with consent.')
      },
      (err) => {
        setCapturingGps(false)
        setGpsMessage(err?.message || 'Unable to obtain GPS coordinates.')
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  const handleSubmitVisit = async (e) => {
    e.preventDefault()
    if (!customerId) {
      setFormError('Select a customer for this field visit.')
      return
    }
    setSubmitting(true)
    setFormError('')
    try {
      const payload = {
        customerId: Number(customerId),
        loanId: loanId ? Number(loanId) : null,
        visitAt: visitAt ? `${visitAt}:00+05:30` : undefined,
        outcome,
        notes: notes.trim(),
        nextFollowUpDate: nextFollowUpDate || null,
        locationConsented,
      }
      if (locationConsented && latitude !== '' && longitude !== '') {
        payload.latitude = Number(latitude)
        payload.longitude = Number(longitude)
        if (locationAccuracyM !== '') payload.locationAccuracyM = Number(locationAccuracyM)
        if (locationLabel.trim()) payload.locationLabel = locationLabel.trim()
      }

      const res = await createFieldVisit(payload)
      setIsModalOpen(false)
      setBanner({
        tone: 'info',
        message: res?.message || 'Field visit recorded successfully.',
      })
      loadVisits()
      onStatsChange?.()
    } catch (err) {
      setFormError(extractApiError(err, 'Failed to record field visit.'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleToggleFollowUp = async (visit) => {
    setUpdatingVisitId(visit.id)
    setBanner(null)
    try {
      const res = await completeFieldVisitFollowUp(visit.id, {
        completed: !visit.followUpCompleted,
      })
      setBanner({
        tone: 'info',
        message: res?.message || 'Follow-up status updated.',
      })
      loadVisits()
      onStatsChange?.()
    } catch (err) {
      setBanner({
        tone: 'error',
        message: extractApiError(err, 'Failed to update follow-up status.'),
      })
    } finally {
      setUpdatingVisitId(null)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <StatusBanner tone={banner?.tone} message={banner?.message} />

      <div className="flex flex-col gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={APP_UI.filterGroup}>
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
                placeholder="Search customer, loan or notes"
                className={APP_UI.filterSearch}
              />
            </div>

            <select
              aria-label="Filter by outcome"
              value={outcomeFilter}
              onChange={(e) => {
                setOutcomeFilter(e.target.value)
                setPage(1)
              }}
              className={APP_UI.filterSelectAuto}
            >
              <option value="all">All Outcomes</option>
              {VISIT_OUTCOMES.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>

            {isAdminOrManager ? (
              <select
                aria-label="Filter by collector"
                value={collectorFilter}
                onChange={(e) => {
                  setCollectorFilter(e.target.value)
                  setPage(1)
                }}
                className={APP_UI.filterSelectAuto}
              >
                <option value="all">All Collectors</option>
                {collectors.map((c) => (
                  <option key={c.collectorId} value={c.collectorId}>
                    {c.collectorName}
                  </option>
                ))}
              </select>
            ) : null}

            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111]">
              <input
                type="checkbox"
                checked={pendingFollowUpOnly}
                onChange={(e) => {
                  setPendingFollowUpOnly(e.target.checked)
                  setPage(1)
                }}
                className="h-3.5 w-3.5 accent-[#111111]"
              />
              Pending Follow-ups
            </label>
          </div>

          {canCreate ? (
            <button
              type="button"
              onClick={handleOpenModal}
              className={APP_UI.btnPrimary}
            >
              <ClipboardPlus className="h-4 w-4" aria-hidden="true" />
              Record Field Visit
            </button>
          ) : null}
        </div>
      </div>

      <section className={APP_UI.sectionCard}>
        <div className={APP_UI.sectionCardHeader}>
          <h2 className="text-sm font-semibold text-[#111111]">
            Field Visit History ({pagination.total || items.length})
          </h2>
        </div>

        {isLoading ? (
          <AppLoadingState message="Loading field visits..." />
        ) : errorMessage ? (
          <AppErrorState message={errorMessage} onRetry={() => loadVisits()} />
        ) : items.length === 0 ? (
          <AppEmptyState message="No field visits match the selected filters." />
        ) : (
          <>
            <div className={APP_UI.mobileCardList}>
              {items.map((v) => (
                <div key={v.id} className={APP_UI.mobileCardItem}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#111111]">
                        {v.customerName}
                      </p>
                      <p className="text-xs text-[#6B7280]">
                        {v.customerMobile || 'No mobile'} {v.loanCode ? `· ${v.loanCode}` : ''}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${getOutcomeBadgeClass(v.outcome)}`}
                    >
                      {v.outcome}
                    </span>
                  </div>
                  <p className="text-xs text-[#4B5563]">
                    {v.customerAddress || 'Address not on file'}
                  </p>
                  {v.notes ? (
                    <p className="rounded-lg bg-[#FAFAFA] p-2 text-xs text-[#374151]">
                      {v.notes}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280]">
                    <span>Visit: {formatLoanDate(v.visitDate)}</span>
                    {v.nextFollowUpDate ? (
                      <span>
                        Follow-up: {formatLoanDate(v.nextFollowUpDate)}{' '}
                        {v.followUpCompleted ? '(Done)' : '(Pending)'}
                      </span>
                    ) : null}
                  </div>
                  {canCreate && v.nextFollowUpDate ? (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={updatingVisitId === v.id}
                        onClick={() => handleToggleFollowUp(v)}
                        className={APP_UI.rowBtn}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {v.followUpCompleted ? 'Reopen Follow-up' : 'Mark Follow-up Done'}
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[960px] border-collapse text-left">
                <thead>
                  <tr className={APP_UI.tableHeadRow}>
                    <th className={APP_UI.tableHeadCell}>Visit Date</th>
                    <th className={APP_UI.tableHeadCell}>Customer</th>
                    <th className={APP_UI.tableHeadCell}>Address</th>
                    <th className={APP_UI.tableHeadCell}>Assigned Loan</th>
                    {isAdminOrManager ? (
                      <th className={APP_UI.tableHeadCell}>Collector</th>
                    ) : null}
                    <th className={APP_UI.tableHeadCell}>Outcome</th>
                    <th className={APP_UI.tableHeadCell}>Follow-up</th>
                    <th className={APP_UI.tableHeadCell}>Notes / GPS</th>
                    <th className={APP_UI.tableHeadCellRight}>Action</th>
                  </tr>
                </thead>
                <tbody className={APP_UI.tableBody}>
                  {items.map((v) => (
                    <tr key={v.id} className={APP_UI.tableBodyRow}>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-[#111111]">
                        {formatLoanDate(v.visitDate)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#111111]">{v.customerName}</p>
                        <p className="text-[11px] text-[#6B7280]">{v.customerMobile || '—'}</p>
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-3 text-xs text-[#4B5563]" title={v.customerAddress}>
                        {v.customerAddress || '—'}
                      </td>
                      <td className="px-4 py-3">
                        {v.loanCode ? (
                          <div>
                            <p className="font-mono font-semibold text-[#111111]">{v.loanCode}</p>
                            {v.loanOutstandingAmount !== null ? (
                              <p className="text-[11px] text-[#6B7280]">
                                Bal: {INR_FORMATTER.format(v.loanOutstandingAmount)}
                              </p>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[#6B7280]">Customer-level</span>
                        )}
                      </td>
                      {isAdminOrManager ? (
                        <td className={APP_UI.tableCell}>{v.collectorName || '—'}</td>
                      ) : null}
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium ${getOutcomeBadgeClass(v.outcome)}`}
                        >
                          {v.outcome}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {v.nextFollowUpDate ? (
                          <div>
                            <p className="font-medium text-[#111111]">
                              {formatLoanDate(v.nextFollowUpDate)}
                            </p>
                            <p className="text-[11px] text-[#6B7280]">
                              {v.followUpCompleted ? 'Completed' : 'Pending'}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[#9CA3AF]">—</span>
                        )}
                      </td>
                      <td className="max-w-[210px] px-4 py-3 text-xs text-[#4B5563]">
                        <p className="truncate" title={v.notes}>
                          {v.notes || '—'}
                        </p>
                        {v.locationConsented && v.latitude !== null ? (
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[#6B7280]">
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                            {v.latitude}, {v.longitude}
                          </p>
                        ) : null}
                      </td>
                      <td className={APP_UI.tableCellActions}>
                        {canCreate && v.nextFollowUpDate ? (
                          <button
                            type="button"
                            disabled={updatingVisitId === v.id}
                            onClick={() => handleToggleFollowUp(v)}
                            className={APP_UI.rowBtn}
                          >
                            {v.followUpCompleted ? 'Reopen' : 'Mark Done'}
                          </button>
                        ) : (
                          <span className="text-[#9CA3AF]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pagination.totalPages > 1 ? (
              <div className={APP_UI.paginationBar}>
                <span>
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className={APP_UI.rowBtn}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= pagination.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    className={APP_UI.rowBtn}
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>

      <ModalShell
        isOpen={isModalOpen}
        title="Record Field Visit"
        subtitle="Log customer visit outcome, notes and optional follow-up."
        size="lg"
        disabled={submitting}
        onClose={() => setIsModalOpen(false)}
      >
        <form onSubmit={handleSubmitVisit} className={APP_UI.modalFormBody}>
          <StatusBanner tone="error" message={formError} />

          <CustomerLoanSelector
            canViewCustomers={canViewCustomers}
            canViewLoans={canViewLoans}
            customerId={customerId}
            loanId={loanId}
            onSelectCustomer={(nextId, custObj) => {
              setCustomerId(nextId)
              setSelectedCustomer(custObj)
              setLoanId('')
              setSelectedLoan(null)
            }}
            onSelectLoan={(nextLoanId, loanObj) => {
              setLoanId(nextLoanId)
              setSelectedLoan(loanObj)
            }}
          />

          {selectedCustomer ? (
            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3 text-xs text-[#374151]">
              <p className="font-semibold text-[#111111]">
                {selectedCustomer.fullName} · {selectedCustomer.mobileNumber || 'No mobile'}
              </p>
              <p className="mt-1">{buildCustomerAddressLabel(selectedCustomer)}</p>
              {selectedLoan ? (
                <p className="mt-1 font-mono text-[11px] text-[#111111]">
                  Loan {selectedLoan.loanCode} · Outstanding:{' '}
                  {INR_FORMATTER.format(selectedLoan.outstandingAmount || 0)}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#111111]">
                Visit Date & Time (IST)
              </label>
              <input
                type="datetime-local"
                value={visitAt}
                onChange={(e) => setVisitAt(e.target.value)}
                className={APP_UI.filterControl + ' sm:w-full'}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#111111]">
                Visit Outcome *
              </label>
              <select
                required
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                className={APP_UI.filterControl + ' sm:w-full'}
              >
                {VISIT_OUTCOMES.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#111111]">
                Next Follow-up Date
              </label>
              <input
                type="date"
                min={todayYmd}
                value={nextFollowUpDate}
                onChange={(e) => setNextFollowUpDate(e.target.value)}
                className={APP_UI.filterControl + ' sm:w-full'}
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#111111]">
              Visit Notes
            </label>
            <textarea
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summarize conversation, customer availability, or follow-up details"
              className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none"
            />
          </div>

          <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#111111]">
                <input
                  type="checkbox"
                  checked={locationConsented}
                  onChange={(e) => {
                    const checked = e.target.checked
                    setLocationConsented(checked)
                    if (!checked) {
                      setLatitude('')
                      setLongitude('')
                      setLocationAccuracyM('')
                      setLocationLabel('')
                      setGpsMessage('')
                    }
                  }}
                  className="h-4 w-4 accent-[#111111]"
                />
                Optional GPS Location Capture (Explicit Consent Required)
              </label>

              {locationConsented ? (
                <button
                  type="button"
                  disabled={capturingGps}
                  onClick={handleCaptureGps}
                  className={APP_UI.rowBtn}
                >
                  {capturingGps ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Capture Current GPS
                </button>
              ) : null}
            </div>
            {gpsMessage ? (
              <p className="mt-2 text-[11px] text-[#4B5563]">{gpsMessage}</p>
            ) : null}
            {locationConsented && latitude && longitude ? (
              <p className="mt-1 font-mono text-[11px] text-[#111111]">
                Coordinates: {latitude}, {longitude}
                {locationAccuracyM ? ` (±${locationAccuracyM}m)` : ''}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setIsModalOpen(false)}
              className={APP_UI.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={APP_UI.btnPrimary}
            >
              {submitting ? 'Saving...' : 'Save Field Visit'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  )
}
