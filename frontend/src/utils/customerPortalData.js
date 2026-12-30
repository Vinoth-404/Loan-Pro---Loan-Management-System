function formatYmdFromDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function getKolkataTodayYmd(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
  } catch {
    return formatYmdFromDate(now)
  }
}

export const getLocalTodayYmd = getKolkataTodayYmd

export function addDaysYmd(ymd, days) {
  const match = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return ''
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days),
  )
  return dt.toISOString().slice(0, 10)
}

export function getCustomerInstallmentStatus({
  dueDate,
  paidAmount = 0,
  remainingAmount,
  persistedStatus,
  todayYmd = getKolkataTodayYmd(),
}) {
  if (persistedStatus === 'Waived') return 'Waived'
  if (Number(remainingAmount || 0) <= 0 || persistedStatus === 'Paid') {
    return 'Paid'
  }
  if (dueDate && todayYmd && dueDate < todayYmd) return 'Overdue'
  if (Number(paidAmount || 0) > 0) return 'Partially Paid'
  return 'Upcoming'
}

function getScheduleRowsFromDetail(loanDetail) {
  if (!loanDetail) return []
  if (Array.isArray(loanDetail.schedule)) return loanDetail.schedule
  if (Array.isArray(loanDetail.schedules)) return loanDetail.schedules
  return []
}

export function buildCustomerInstallmentQueue(
  loanDetailsList = [],
  todayYmd = getKolkataTodayYmd(),
  fallbackCollectionItems = [],
) {
  const items = []
  const seenKeys = new Set()

  for (const detail of loanDetailsList) {
    const loan = detail?.loan
    if (!loan || !['Active', 'Closed'].includes(loan.status)) continue
    const schedules = getScheduleRowsFromDetail(detail)

    for (const sched of schedules) {
      const dueDate = String(sched.dueDate || '').slice(0, 10)
      const principalDue = Number(sched.principalDue ?? 0)
      const interestDue = Number(sched.interestDue ?? 0)
      const installmentAmount = Number(sched.totalDue ?? sched.installmentAmount ?? 0)
      const paidAmount = Number(sched.amountPaid ?? sched.paidAmount ?? 0)
      const remainingAmount = Number(
        sched.remainingAmount ?? sched.balanceAmount ?? Math.max(0, installmentAmount - paidAmount),
      )
      const status = getCustomerInstallmentStatus({
        dueDate,
        paidAmount,
        remainingAmount,
        persistedStatus: sched.status,
        todayYmd,
      })
      const dedupKey = `${loan.id}-${Number(sched.installmentNumber)}`
      seenKeys.add(dedupKey)

      items.push({
        key: `${loan.id}-${sched.id || sched.installmentNumber}`,
        scheduleId: sched.id,
        loanId: loan.id,
        loanCode: loan.loanCode,
        loanTypeName: loan.loanTypeName || '',
        loanStatus: loan.status,
        repaymentFrequencyName: loan.repaymentFrequencyName || loan.repaymentFrequencyCode || '',
        installmentNumber: Number(sched.installmentNumber),
        dueDate,
        principalDue,
        interestDue,
        installmentAmount,
        paidAmount,
        remainingAmount,
        status,
        isDueToday: Boolean(
          remainingAmount > 0 && status !== 'Waived' && dueDate && dueDate === todayYmd,
        ),
        isPartiallyPaid: paidAmount > 0 && remainingAmount > 0,
        isEligibleForPayment:
          loan.status === 'Active' && remainingAmount > 0 && status !== 'Waived',
      })
    }
  }

  if (Array.isArray(fallbackCollectionItems)) {
    for (const colItem of fallbackCollectionItems) {
      if (!colItem?.loanId || !colItem?.installmentNumber) continue
      const dedupKey = `${colItem.loanId}-${Number(colItem.installmentNumber)}`
      if (seenKeys.has(dedupKey)) continue
      seenKeys.add(dedupKey)

      const dueDate = String(colItem.dueDate || '').slice(0, 10)
      const installmentAmount = Number(colItem.installmentAmount || 0)
      const paidAmount = Number(colItem.paidAmount || 0)
      const remainingAmount = Number(colItem.balanceAmount ?? 0)
      const status = getCustomerInstallmentStatus({
        dueDate,
        remainingAmount,
        persistedStatus: colItem.status,
        todayYmd,
      })

      items.push({
        key: `${colItem.loanId}-${colItem.scheduleId || colItem.installmentNumber}`,
        scheduleId: colItem.scheduleId,
        loanId: colItem.loanId,
        loanCode: colItem.loanCode,
        loanStatus: colItem.loanStatus || 'Active',
        repaymentFrequencyName: colItem.repaymentFrequencyName || colItem.repaymentFrequencyCode || '',
        installmentNumber: Number(colItem.installmentNumber),
        dueDate,
        installmentAmount,
        paidAmount,
        remainingAmount,
        status,
        isPartiallyPaid: paidAmount > 0 && remainingAmount > 0,
        isEligibleForPayment:
          (colItem.loanStatus || 'Active') === 'Active' &&
          remainingAmount > 0 &&
          status !== 'Waived',
      })
    }
  }

  const priorityRank = (item) => {
    if (item.status === 'Overdue') return 0
    if (item.status === 'Due Today') return 1
    if (item.status === 'Upcoming') return 2
    return 3
  }

  items.sort((a, b) => {
    const rankDiff = priorityRank(a) - priorityRank(b)
    if (rankDiff !== 0) return rankDiff
    if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate)
    if (a.loanCode !== b.loanCode) return a.loanCode.localeCompare(b.loanCode)
    return a.installmentNumber - b.installmentNumber
  })

  return items
}

export function enrichCustomerLoans(
  loans = [],
  loanDetailsList = [],
  todayYmd = getLocalTodayYmd(),
) {
  const detailById = new Map()
  for (const detail of loanDetailsList) {
    if (detail?.loan?.id) {
      detailById.set(Number(detail.loan.id), detail)
    }
  }

  return loans.map((loan) => {
    const detail = detailById.get(Number(loan.id))
    const schedules = getScheduleRowsFromDetail(detail)
    const totalInstallments =
      schedules.length > 0 ? schedules.length : Number(loan.numberOfInstallments || 0)

    let paidInstallments = 0
    let remainingInstallments = totalInstallments
    let nextDueDate = null
    let nextInstallmentAmount = null

    if (schedules.length > 0) {
      paidInstallments = schedules.filter(
        (s) => Number(s.remainingAmount || 0) <= 0 || s.status === 'Paid' || s.status === 'Waived',
      ).length
      const unpaid = schedules
        .filter((s) => Number(s.remainingAmount || 0) > 0 && s.status !== 'Waived')
        .sort((a, b) => {
          const da = String(a.dueDate || '')
          const db = String(b.dueDate || '')
          if (da !== db) return da.localeCompare(db)
          return Number(a.installmentNumber) - Number(b.installmentNumber)
        })
      remainingInstallments = unpaid.length

      if (loan.status === 'Active' && unpaid.length > 0) {
        const nextRow =
          unpaid.find((s) => String(s.dueDate || '').slice(0, 10) >= todayYmd) ||
          unpaid[0]
        nextDueDate = String(nextRow.dueDate || '').slice(0, 10) || null
        nextInstallmentAmount = Number(nextRow.remainingAmount || 0)
      }
    }

    return {
      ...loan,
      totalInstallments,
      paidInstallments,
      remainingInstallments,
      nextDueDate,
      nextInstallmentAmount,
    }
  })
}

export function computeCustomerDashboardSummary({
  profileData = null,
  loans = [],
  installments = [],
  payments = [],
  overdueData = null,
  todayYmd = getKolkataTodayYmd(),
}) {
  const activeLoansCount = loans.filter((l) => l.status === 'Active').length
  const fundedLoans = loans.filter((l) =>
    ['Disbursed', 'Active', 'Closed'].includes(l.status),
  )
  const fs = profileData?.financialSummary || null

  const totalLoanAmount =
    fs && fs.totalBorrowed !== null && fs.totalBorrowed !== undefined
      ? Number(fs.totalBorrowed)
      : fundedLoans.reduce((sum, l) => sum + Number(l.principalAmount || 0), 0)

  const totalAmountPaid =
    fs && fs.totalRepaid !== null && fs.totalRepaid !== undefined
      ? Number(fs.totalRepaid)
      : fundedLoans.reduce((sum, l) => sum + Number(l.totalPaid || 0), 0)

  const outstandingBalance =
    fs && fs.pendingAmount !== null && fs.pendingAmount !== undefined
      ? Number(fs.pendingAmount)
      : fundedLoans.reduce((sum, l) => sum + Number(l.outstandingAmount || 0), 0)

  const overdueAmount =
    fs && fs.overdueAmount !== null && fs.overdueAmount !== undefined
      ? Number(fs.overdueAmount)
      : overdueData?.items
        ? overdueData.items.reduce((sum, i) => sum + Number(i.balanceAmount || 0), 0)
        : fundedLoans.reduce((sum, l) => sum + Number(l.overdueAmount || 0), 0)

  const activeUnpaid = installments
    .filter((i) => i.loanStatus === 'Active' && i.remainingAmount > 0 && i.status !== 'Waived')
    .sort((a, b) => {
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate)
      return a.installmentNumber - b.installmentNumber
    })

  const nextInstallment =
    activeUnpaid.find((i) => i.dueDate >= todayYmd) || activeUnpaid[0] || null

  const overdueInstallmentsCount = installments.filter(
    (i) => i.loanStatus === 'Active' && i.status === 'Overdue',
  ).length

  const paidInHistoryTotal = payments.reduce(
    (sum, p) => sum + Number(p.totalPaid || 0),
    0,
  )

  return {
    activeLoansCount,
    totalLoanAmount,
    totalAmountPaid:
      totalAmountPaid > 0 || paidInHistoryTotal === 0
        ? totalAmountPaid
        : paidInHistoryTotal,
    outstandingBalance,
    nextInstallmentAmount: nextInstallment ? nextInstallment.remainingAmount : null,
    nextDueDate: nextInstallment ? nextInstallment.dueDate : null,
    nextInstallmentLoanCode: nextInstallment ? nextInstallment.loanCode : '',
    nextInstallmentNumber: nextInstallment ? nextInstallment.installmentNumber : null,
    overdueAmount,
    overdueInstallmentsCount,
  }
}

export function deriveCustomerNotifications({
  loans = [],
  loanDetailsList = [],
  payments = [],
  todayYmd = getKolkataTodayYmd(),
  formatAmount = (val) => `₹${Number(val || 0).toFixed(2)}`,
}) {
  const notifications = []
  const installments = buildCustomerInstallmentQueue(loanDetailsList, todayYmd)
  const sevenDaysOut = addDaysYmd(todayYmd, 7)

  const overdue = installments.filter(
    (i) => i.loanStatus === 'Active' && i.status === 'Overdue',
  )
  for (const item of overdue) {
    notifications.push({
      id: `overdue-${item.loanId}-${item.installmentNumber}`,
      category: 'due',
      categoryLabel: 'Overdue',
      title: `Overdue Installment #${item.installmentNumber} (${item.loanCode})`,
      message: `Installment #${item.installmentNumber} was due on ${item.dueDate} with ${formatAmount(item.remainingAmount)} remaining.`,
      amount: item.remainingAmount,
      date: item.dueDate,
      link: '/dashboard/payments',
      linkLabel: 'View Payments',
      sortPriority: 1,
    })
  }

  const dueToday = installments.filter(
    (i) => i.loanStatus === 'Active' && i.isDueToday,
  )
  for (const item of dueToday) {
    notifications.push({
      id: `due-today-${item.loanId}-${item.installmentNumber}`,
      category: 'due',
      categoryLabel: 'Due Today',
      title: `Payment Due Today (${item.loanCode})`,
      message: `Installment #${item.installmentNumber} for ${item.loanCode} is due today (${item.dueDate}). Remaining balance: ${formatAmount(item.remainingAmount)}.`,
      amount: item.remainingAmount,
      date: item.dueDate,
      link: '/dashboard/payments',
      linkLabel: 'View Payments',
      sortPriority: 2,
    })
  }

  const upcomingWindow = installments.filter(
    (i) =>
      i.loanStatus === 'Active' &&
      i.status === 'Upcoming' &&
      (!sevenDaysOut || i.dueDate <= sevenDaysOut),
  )
  const upcomingToShow =
    upcomingWindow.length > 0
      ? upcomingWindow.slice(0, 5)
      : installments
          .filter((i) => i.loanStatus === 'Active' && i.status === 'Upcoming')
          .slice(0, 2)

  for (const item of upcomingToShow) {
    notifications.push({
      id: `upcoming-${item.loanId}-${item.installmentNumber}`,
      category: 'due',
      categoryLabel: 'Upcoming',
      title: `Upcoming Installment #${item.installmentNumber} (${item.loanCode})`,
      message: `Scheduled due date is ${item.dueDate} with ${formatAmount(item.remainingAmount)} payable.`,
      amount: item.remainingAmount,
      date: item.dueDate,
      link: '/dashboard/payments',
      linkLabel: 'View Schedule',
      sortPriority: 3,
    })
  }

  for (const pmt of payments.slice(0, 15)) {
    const paymentDate = String(pmt.paymentDate || '').slice(0, 10)
    notifications.push({
      id: `payment-${pmt.id}`,
      category: 'payment',
      categoryLabel: 'Receipt Available',
      title: `Payment Received (${pmt.receiptNumber})`,
      message: `Payment of ${formatAmount(pmt.totalPaid || 0)} for ${pmt.loanCode} (Installment #${pmt.installmentNumber}) via ${pmt.paymentMethodName || 'Recorded Method'}. Receipt is ready to view or download.`,
      amount: Number(pmt.totalPaid || 0),
      date: paymentDate,
      link: `/dashboard/payments?receipt=${pmt.id}`,
      linkLabel: 'View Receipt',
      sortPriority: 4,
    })
  }

  const detailById = new Map()
  for (const detail of loanDetailsList) {
    if (detail?.loan?.id) {
      detailById.set(Number(detail.loan.id), detail.loan)
    }
  }

  for (const rawLoan of loans) {
    const loan = detailById.get(Number(rawLoan.id)) || rawLoan
    if (loan.disbursedAt) {
      notifications.push({
        id: `disbursed-${loan.id}`,
        category: 'loan',
        categoryLabel: 'Disbursement',
        title: `Loan Disbursed (${loan.loanCode})`,
        message: `Loan ${loan.loanCode} for ${formatAmount(loan.principalAmount || 0)} has been disbursed (Status: ${loan.status}).`,
        amount: Number(loan.principalAmount || 0),
        date: String(loan.disbursedAt),
        link: `/dashboard/loans/${loan.id}`,
        linkLabel: 'View Loan',
        sortPriority: 5,
      })
    }
    if (loan.approvedAt) {
      notifications.push({
        id: `approved-${loan.id}`,
        category: 'loan',
        categoryLabel: 'Loan Approved',
        title: `Loan Approved (${loan.loanCode})`,
        message: `Your loan application ${loan.loanCode} (${loan.loanTypeName || 'Loan'}) was approved.`,
        amount: Number(loan.principalAmount || 0),
        date: String(loan.approvedAt),
        link: `/dashboard/loans/${loan.id}`,
        linkLabel: 'View Loan',
        sortPriority: 6,
      })
    }
  }

  notifications.sort((a, b) => {
    const pDiff = a.sortPriority - b.sortPriority
    if (pDiff !== 0) return pDiff
    if (a.sortPriority <= 3) {
      return String(a.date || '').localeCompare(String(b.date || ''))
    }
    return String(b.date || '').localeCompare(String(a.date || ''))
  })

  return notifications
}

export function extractCustomerCollectorContacts(
  profileData = null,
  loanDetailsList = [],
) {
  const byKey = new Map()

  for (const detail of loanDetailsList) {
    const loan = detail?.loan
    if (!loan || !loan.assignedCollectorName) continue
    const key = `${loan.assignedCollectorId || loan.assignedCollectorName}-${loan.assignedCollectorMobile || ''}`
    if (!byKey.has(key)) {
      byKey.set(key, {
        name: loan.assignedCollectorName,
        mobileNumber: loan.assignedCollectorMobile || '',
        loanCodes: [loan.loanCode],
      })
    } else {
      const entry = byKey.get(key)
      if (!entry.loanCodes.includes(loan.loanCode)) {
        entry.loanCodes.push(loan.loanCode)
      }
    }
  }

  const cust = profileData?.customer
  if (cust?.assignedCollectorName) {
    const key = `${cust.assignedCollectorId || cust.assignedCollectorName}-${cust.assignedCollectorMobile || ''}`
    if (!byKey.has(key)) {
      byKey.set(key, {
        name: cust.assignedCollectorName,
        mobileNumber: cust.assignedCollectorMobile || '',
        loanCodes: [],
      })
    }
  }

  return Array.from(byKey.values())
}
