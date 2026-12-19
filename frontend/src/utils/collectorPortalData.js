function formatYmdFromDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function getCollectorTodayYmd(now = new Date()) {
  return formatYmdFromDate(now)
}

export function computeCollectorDashboardData({
  customersSummary = null,
  activeLoansTotal = 0,
  collectionsOverview = null,
  overdueData = null,
  recentPayments = [],
  todayYmd = getCollectorTodayYmd(),
}) {
  const colSummary = collectionsOverview?.summary || {}
  const dueItems = Array.isArray(collectionsOverview?.items)
    ? collectionsOverview.items
    : []
  const overdueItems = Array.isArray(overdueData?.items) ? overdueData.items : []

  const byScheduleKey = new Map()

  for (const item of overdueItems) {
    if (!item?.scheduleId || Number(item.balanceAmount || 0) <= 0) continue
    byScheduleKey.set(Number(item.scheduleId), {
      ...item,
      status: 'Overdue',
    })
  }

  for (const item of dueItems) {
    if (!item?.scheduleId || item.loanStatus !== 'Active') continue
    const balance = Number(item.balanceAmount || 0)
    if (balance <= 0) continue
    const dueDate = String(item.dueDate || '').slice(0, 10)
    if (dueDate > todayYmd) continue
    if (!byScheduleKey.has(Number(item.scheduleId))) {
      byScheduleKey.set(Number(item.scheduleId), {
        ...item,
        dueDate,
        status: dueDate < todayYmd ? 'Overdue' : item.status || 'Due Today',
      })
    }
  }

  const dueAndOverdueQueue = Array.from(byScheduleKey.values()).sort((a, b) => {
    const aOver = a.status === 'Overdue' ? 0 : 1
    const bOver = b.status === 'Overdue' ? 0 : 1
    if (aOver !== bOver) return aOver - bOver
    const da = String(a.dueDate || '')
    const db = String(b.dueDate || '')
    if (da !== db) return da.localeCompare(db)
    return Number(a.installmentNumber || 0) - Number(b.installmentNumber || 0)
  })

  return {
    assignedCustomersCount: Number(customersSummary?.totalCustomers || 0),
    assignedActiveLoansCount: Number(activeLoansTotal || 0),
    todaysCollection: Number(colSummary.collectedToday || 0),
    pendingCollection: Number(colSummary.pendingCollection || 0),
    overdueAmount: Number(colSummary.overdueAmount || 0),
    dueTodayAmount: Number(colSummary.todaysDue || colSummary.periodDue || 0),
    dueTodayPendingCount: Number(colSummary.todaysPendingCount || 0),
    overdueCount: Number(colSummary.overdueCount || 0),
    dueAndOverdueQueue,
    recentReceipts: Array.isArray(recentPayments)
      ? recentPayments.slice(0, 8)
      : [],
  }
}

function toTimestampMs(value) {
  if (!value) return 0
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : 0
}

/**
 * Derives Collector notifications strictly from verified Admin assignment
 * audit events belonging to the authenticated Collector. Never fabricates
 * assignment dates or generates payment, receipt, due, or overdue alerts.
 */
export function deriveCollectorNotifications({
  collectorUserId = null,
  customerProfiles = [],
  loanDetailsList = [],
}) {
  const uid = Number(collectorUserId)
  if (!Number.isFinite(uid) || uid <= 0) return []

  const seenIds = new Set()
  const notifications = []

  for (const profile of Array.isArray(customerProfiles) ? customerProfiles : []) {
    const customer = profile?.customer
    if (!customer || Number(customer.assignedCollectorId) !== uid) continue

    const auditLogs = Array.isArray(profile?.auditLogs) ? profile.auditLogs : []
    for (const log of auditLogs) {
      if (!log?.id || !log?.createdAt) continue
      if (log.actorRole !== 'Admin') continue
      if (
        log.eventType !== 'COLLECTOR_ASSIGNED' &&
        log.eventType !== 'COLLECTOR_REASSIGNED'
      ) {
        continue
      }
      if (Number(log.details?.collectorId) !== uid) continue

      const id = `customer-assign-${customer.id}-${log.id}`
      if (seenIds.has(id)) continue
      seenIds.add(id)

      notifications.push({
        id,
        type: 'customer_assigned',
        typeLabel: 'Customer Assigned',
        customerId: customer.id,
        customerName: customer.fullName || 'Customer',
        customerCode: customer.customerCode || `CUST-${customer.id}`,
        assignedAt: String(log.createdAt),
        link: `/dashboard/customers/${customer.id}`,
        linkLabel: 'View Customer',
      })
    }
  }

  for (const detail of Array.isArray(loanDetailsList) ? loanDetailsList : []) {
    const loan = detail?.loan
    if (!loan || Number(loan.assignedCollectorId) !== uid) continue

    const auditLogs = Array.isArray(detail?.auditLogs) ? detail.auditLogs : []
    for (const log of auditLogs) {
      if (!log?.id || !log?.createdAt) continue
      if (log.actorRole !== 'Admin') continue

      let targetCollectorId = null
      if (log.eventType === 'LOAN_COLLECTOR_ASSIGNED') {
        targetCollectorId = log.details?.collectorId
      } else if (log.eventType === 'AUTHORIZED_CORRECTION') {
        targetCollectorId = log.details?.changes?.assignedCollectorId?.to
      } else {
        continue
      }

      if (Number(targetCollectorId) !== uid) continue

      const id = `loan-assign-${loan.id}-${log.id}`
      if (seenIds.has(id)) continue
      seenIds.add(id)

      notifications.push({
        id,
        type: 'loan_assigned',
        typeLabel: 'Loan Assigned',
        loanId: loan.id,
        loanCode: loan.loanCode || `LN-${loan.id}`,
        customerName: loan.customerName || 'Customer',
        loanAmount: Number(loan.principalAmount || 0),
        assignedAt: String(log.createdAt),
        link: `/dashboard/loans/${loan.id}`,
        linkLabel: 'View Loan',
      })
    }
  }

  notifications.sort((a, b) => {
    const tsDiff = toTimestampMs(b.assignedAt) - toTimestampMs(a.assignedAt)
    if (tsDiff !== 0) return tsDiff
    return String(b.id).localeCompare(String(a.id))
  })

  return notifications
}

/**
 * Annotates verified assignment notifications with `isNew` using previously
 * seen event IDs and returns the updated seen-ID array for persistence.
 */
export function annotateSeenAssignmentNotifications(
  notifications = [],
  previouslySeenIds = [],
) {
  const seenSet = new Set(
    (Array.isArray(previouslySeenIds) ? previouslySeenIds : []).map((id) =>
      String(id),
    ),
  )

  const items = (Array.isArray(notifications) ? notifications : []).map(
    (item) => ({
      ...item,
      isNew: !seenSet.has(String(item.id)),
    }),
  )

  const nextSeenIds = Array.from(
    new Set([...seenSet, ...items.map((item) => String(item.id))]),
  )

  return { items, nextSeenIds }
}
