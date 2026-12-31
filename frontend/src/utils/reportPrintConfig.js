import {
  formatReportDateDDMMYYYY,
  formatReportDateTimeDDMMYYYY,
  formatReportInr,
} from './loanFormat.js'

function sumRows(rows = [], key) {
  return rows.reduce((sum, row) => sum + Number(row?.[key] || 0), 0)
}

export function formatReportPeriodLabel(dateRange) {
  if (dateRange?.dateFrom || dateRange?.dateTo) {
    const fromLabel = dateRange.dateFrom
      ? formatReportDateDDMMYYYY(dateRange.dateFrom)
      : 'Start'
    const toLabel = dateRange.dateTo
      ? formatReportDateDDMMYYYY(dateRange.dateTo)
      : 'Present'
    return `${fromLabel} to ${toLabel}`
  }
  return 'All Dates'
}

export function getReportGeneratedTimestamp(data) {
  if (data?.generatedAt) {
    return formatReportDateTimeDDMMYYYY(data.generatedAt)
  }
  return formatReportDateTimeDDMMYYYY(new Date())
}

function resolveCurrencyLabel(data) {
  const code = data?.businessSettings?.currency || 'INR'
  return code === 'INR' ? 'INR (₹)' : code
}

function buildMetricsFromSummary(entries) {
  return entries.map(([label, value]) => ({ label, value }))
}

function findNamedOption(list = [], id, fallbackLabel, itemLabelKey = 'name') {
  if (!id || id === 'all') return fallbackLabel
  if (id === 'unassigned') return 'Unassigned'
  const match = list.find((item) => String(item.id) === String(id))
  return match?.[itemLabelKey] || `#${id}`
}

export function buildReportPrintProps(reportKey, data, filters = {}) {
  const safeData = data || {}
  const summary = safeData.summary || {}
  const items = Array.isArray(safeData.items) ? safeData.items : []
  const currencyLabel = resolveCurrencyLabel(safeData)
  const periodLabel = formatReportPeriodLabel(safeData.dateRange)
  const generatedAt = getReportGeneratedTimestamp(safeData)
  const companyProfile = safeData.companyProfile || {}

  if (reportKey === 'loans') {
    const loanTypeLabel = findNamedOption(
      safeData.metadata?.loanTypes,
      filters.loanTypeId,
      'All Loan Types',
    )
    const statusLabel =
      filters.status && filters.status !== 'all'
        ? filters.status
        : 'All Statuses'

    return {
      companyProfile,
      title: 'LOAN PORTFOLIO REPORT',
      subtitle: 'Portfolio Exposure & Principal Statement',
      generatedAt,
      metaItems: [
        { label: 'Reporting Period', value: periodLabel },
        { label: 'Loan Type', value: loanTypeLabel },
        { label: 'Loan Status', value: statusLabel },
        { label: 'Currency', value: currencyLabel },
      ],
      executiveSummary: buildMetricsFromSummary([
        ['Total Loans', String(summary.totalLoans ?? 0)],
        ['Active Loans', String(summary.activeLoans ?? 0)],
        ['Closed Loans', String(summary.closedLoans ?? 0)],
        ['Rejected Loans', String(summary.rejectedLoans ?? 0)],
        ['Disbursed Amount', formatReportInr(summary.disbursedAmount || 0)],
        [
          'Outstanding Principal',
          formatReportInr(summary.outstandingPrincipal || 0),
        ],
      ]),
      sectionTitle: 'DETAILED LOAN REGISTER',
      countLabel: 'Loans in Scope',
      columns: [
        { key: 'loanCode', label: 'Loan ID', printWidth: '12%', align: 'left' },
        {
          key: 'customerName',
          label: 'Customer Name',
          printWidth: '19%',
          align: 'left',
        },
        { key: 'loanType', label: 'Loan Type', printWidth: '14%', align: 'left' },
        {
          key: 'loanAmount',
          label: 'Loan Amount',
          printWidth: '14%',
          align: 'right',
          printRender: (row) => formatReportInr(row.loanAmount || 0),
        },
        {
          key: 'disbursedDate',
          label: 'Disbursed Date',
          printWidth: '12%',
          align: 'center',
          printRender: (row) =>
            row.disbursedDate
              ? formatReportDateDDMMYYYY(row.disbursedDate)
              : '—',
        },
        {
          key: 'loanStatus',
          label: 'Loan Status',
          printWidth: '13%',
          align: 'center',
        },
        {
          key: 'outstandingBalance',
          label: 'Outstanding Balance',
          printWidth: '16%',
          align: 'right',
          printRender: (row) => formatReportInr(row.outstandingBalance || 0),
        },
      ],
      rows: items,
      totalsRow: {
        totalLabel: `Total (${items.length} Loans)`,
        loanAmount: formatReportInr(sumRows(items, 'loanAmount')),
        outstandingBalance: formatReportInr(sumRows(items, 'outstandingBalance')),
      },
      emptyMessage: 'No loan records match the selected reporting criteria.',
    }
  }

  if (reportKey === 'collections') {
    const viewLabels = {
      daily: 'Daily Collection',
      weekly: 'Weekly Collection',
      monthly: 'Monthly Collection',
    }
    const activeViewLabel =
      viewLabels[filters.viewType || safeData.viewType] || 'Daily Collection'
    const collectorLabel = findNamedOption(
      safeData.metadata?.collectors,
      filters.collectorId,
      'All Collectors',
      'fullName',
    )
    const methodLabel = findNamedOption(
      safeData.metadata?.paymentMethods,
      filters.paymentMethodId,
      'All Payment Methods',
    )

    return {
      companyProfile,
      title: `COLLECTION REPORT — ${activeViewLabel.toUpperCase()}`,
      subtitle: 'Installment Recovery & Collection Register',
      generatedAt,
      metaItems: [
        { label: 'Reporting Period', value: periodLabel },
        { label: 'Payment Method', value: methodLabel },
        { label: 'Collector', value: collectorLabel },
        { label: 'Currency', value: currencyLabel },
      ],
      executiveSummary: buildMetricsFromSummary([
        ['Total Due', formatReportInr(summary.totalDue || 0)],
        ['Total Collected', formatReportInr(summary.totalCollected || 0)],
        ['Pending Amount', formatReportInr(summary.pendingAmount || 0)],
        ['Collection Count', String(summary.collectionCount ?? 0)],
      ]),
      sectionTitle: 'COLLECTION TRANSACTIONS',
      countLabel: 'Receipts',
      columns: [
        {
          key: 'paymentDate',
          label: 'Payment Date',
          printWidth: '12%',
          align: 'center',
          printRender: (row) => formatReportDateDDMMYYYY(row.paymentDate),
        },
        {
          key: 'customerName',
          label: 'Customer Name',
          printWidth: '20%',
          align: 'left',
        },
        { key: 'loanCode', label: 'Loan ID', printWidth: '13%', align: 'left' },
        {
          key: 'installmentNumber',
          label: 'Installment #',
          printWidth: '11%',
          align: 'center',
          printRender: (row) => `#${row.installmentNumber}`,
        },
        {
          key: 'amountCollected',
          label: 'Amount Collected',
          printWidth: '16%',
          align: 'right',
          printRender: (row) => formatReportInr(row.amountCollected || 0),
        },
        {
          key: 'paymentMethod',
          label: 'Payment Method',
          printWidth: '13%',
          align: 'left',
        },
        {
          key: 'collectorName',
          label: 'Collector',
          printWidth: '15%',
          align: 'left',
        },
      ],
      rows: items,
      totalsRow: {
        totalLabel: `Total Collections (${items.length})`,
        amountCollected: formatReportInr(sumRows(items, 'amountCollected')),
      },
      emptyMessage: 'No collection records found for the selected period.',
    }
  }

  if (reportKey === 'pending-overdue') {
    const typeLabels = {
      all: 'Pending & Overdue',
      pending: 'Pending Only',
      overdue: 'Overdue Only',
    }
    const collectorLabel = findNamedOption(
      safeData.metadata?.collectors,
      filters.collectorId,
      'All Collectors',
      'fullName',
    )

    return {
      companyProfile,
      title: 'PENDING & OVERDUE REPORT',
      subtitle: 'Unpaid & Past-Due Installments Statement',
      generatedAt,
      metaItems: [
        { label: 'Reporting Period', value: periodLabel },
        {
          label: 'Installment Type',
          value: typeLabels[filters.statusType] || 'Pending & Overdue',
        },
        { label: 'Collector', value: collectorLabel },
        { label: 'Currency', value: currencyLabel },
      ],
      executiveSummary: buildMetricsFromSummary([
        [
          'Total Pending Amount',
          formatReportInr(summary.totalPendingAmount || 0),
        ],
        [
          'Total Overdue Amount',
          formatReportInr(summary.totalOverdueAmount || 0),
        ],
        ['Pending Installments', String(summary.pendingInstallments ?? 0)],
        ['Overdue Installments', String(summary.overdueInstallments ?? 0)],
      ]),
      sectionTitle: 'PENDING & OVERDUE INSTALLMENTS',
      countLabel: 'Installments',
      columns: [
        {
          key: 'customerName',
          label: 'Customer Name',
          printWidth: '19%',
          align: 'left',
        },
        {
          key: 'mobileNumber',
          label: 'Mobile Number',
          printWidth: '13%',
          align: 'center',
        },
        { key: 'loanCode', label: 'Loan ID', printWidth: '12%', align: 'left' },
        {
          key: 'dueDate',
          label: 'Due Date',
          printWidth: '12%',
          align: 'center',
          printRender: (row) => formatReportDateDDMMYYYY(row.dueDate),
        },
        {
          key: 'daysOverdue',
          label: 'Status / Overdue',
          printWidth: '14%',
          align: 'center',
          printRender: (row) =>
            row.statusKind === 'Overdue'
              ? `${row.daysOverdue}d Overdue`
              : 'Pending (0)',
        },
        {
          key: 'outstandingAmount',
          label: 'Outstanding Amount',
          printWidth: '15%',
          align: 'right',
          printRender: (row) => formatReportInr(row.outstandingAmount || 0),
        },
        {
          key: 'assignedCollectorName',
          label: 'Assigned Collector',
          printWidth: '15%',
          align: 'left',
        },
      ],
      rows: items,
      totalsRow: {
        totalLabel: `Total Outstanding (${items.length})`,
        outstandingAmount: formatReportInr(sumRows(items, 'outstandingAmount')),
      },
      emptyMessage: 'No pending or overdue installments found.',
    }
  }

  if (reportKey === 'collector-performance') {
    const collectorLabel = findNamedOption(
      safeData.metadata?.collectors,
      filters.collectorId,
      'All Collectors',
      'fullName',
    )
    const detailRecords = Array.isArray(safeData.detailRecords)
      ? safeData.detailRecords
      : []
    const sections = [
      {
        key: 'summary',
        title: 'COLLECTOR PERFORMANCE SUMMARY',
        countLabel: 'Collectors',
        columns: [
          {
            key: 'collectorName',
            label: 'Collector Name',
            printWidth: '22%',
            align: 'left',
          },
          {
            key: 'assignedCustomers',
            label: 'Customers',
            printWidth: '11%',
            align: 'right',
          },
          {
            key: 'assignedActiveLoans',
            label: 'Active Loans',
            printWidth: '12%',
            align: 'right',
          },
          {
            key: 'totalAmountDue',
            label: 'Amount Due',
            printWidth: '14%',
            align: 'right',
            printRender: (row) => formatReportInr(row.totalAmountDue || 0),
          },
          {
            key: 'totalAmountCollected',
            label: 'Collected',
            printWidth: '14%',
            align: 'right',
            printRender: (row) => formatReportInr(row.totalAmountCollected || 0),
          },
          {
            key: 'pendingCollection',
            label: 'Pending',
            printWidth: '13%',
            align: 'right',
            printRender: (row) => formatReportInr(row.pendingCollection || 0),
          },
          {
            key: 'overdueCollection',
            label: 'Overdue',
            printWidth: '14%',
            align: 'right',
            printRender: (row) => formatReportInr(row.overdueCollection || 0),
          },
        ],
        rows: items,
        totalsRow: {
          totalLabel: `Total (${items.length} Collectors)`,
          assignedCustomers: String(sumRows(items, 'assignedCustomers')),
          assignedActiveLoans: String(sumRows(items, 'assignedActiveLoans')),
          totalAmountDue: formatReportInr(sumRows(items, 'totalAmountDue')),
          totalAmountCollected: formatReportInr(
            sumRows(items, 'totalAmountCollected'),
          ),
          pendingCollection: formatReportInr(
            sumRows(items, 'pendingCollection'),
          ),
          overdueCollection: formatReportInr(
            sumRows(items, 'overdueCollection'),
          ),
        },
        emptyMessage: 'No collector records found.',
      },
    ]

    if (safeData.selectedCollectorId) {
      sections.push({
        key: 'details',
        title: 'DETAILED COLLECTION RECORDS',
        countLabel: 'Collections',
        columns: [
          {
            key: 'paymentDate',
            label: 'Payment Date',
            printWidth: '14%',
            align: 'center',
            printRender: (row) => formatReportDateDDMMYYYY(row.paymentDate),
          },
          {
            key: 'customerName',
            label: 'Customer Name',
            printWidth: '25%',
            align: 'left',
          },
          {
            key: 'loanCode',
            label: 'Loan ID',
            printWidth: '16%',
            align: 'left',
          },
          {
            key: 'installmentNumber',
            label: 'Installment #',
            printWidth: '13%',
            align: 'center',
            printRender: (row) => `#${row.installmentNumber}`,
          },
          {
            key: 'amountCollected',
            label: 'Amount Collected',
            printWidth: '17%',
            align: 'right',
            printRender: (row) => formatReportInr(row.amountCollected || 0),
          },
          {
            key: 'paymentMethod',
            label: 'Payment Method',
            printWidth: '15%',
            align: 'left',
          },
        ],
        rows: detailRecords,
        totalsRow: {
          totalLabel: `Total Collected (${detailRecords.length})`,
          amountCollected: formatReportInr(
            sumRows(detailRecords, 'amountCollected'),
          ),
        },
        emptyMessage:
          'No collection records for this collector in the selected period.',
      })
    }

    return {
      companyProfile,
      title: 'COLLECTOR PERFORMANCE REPORT',
      subtitle: 'Field Portfolio Recovery & Collection Summary',
      generatedAt,
      metaItems: [
        { label: 'Reporting Period', value: periodLabel },
        { label: 'Collector Scope', value: collectorLabel },
        { label: 'Currency', value: currencyLabel },
      ],
      executiveSummary: buildMetricsFromSummary([
        ['Assigned Customers', String(summary.assignedCustomers ?? 0)],
        ['Assigned Active Loans', String(summary.assignedActiveLoans ?? 0)],
        ['Total Amount Due', formatReportInr(summary.totalAmountDue || 0)],
        [
          'Total Amount Collected',
          formatReportInr(summary.totalAmountCollected || 0),
        ],
        ['Pending Collection', formatReportInr(summary.pendingCollection || 0)],
        ['Overdue Collection', formatReportInr(summary.overdueCollection || 0)],
      ]),
      sections,
    }
  }

  if (reportKey === 'income') {
    const categoryLabels = {
      all: 'All Income Categories',
      interest: 'Interest Income',
      processing_fee: 'Processing Fee Income',
      other: 'Other Income',
    }
    const methodLabel = findNamedOption(
      safeData.metadata?.paymentMethods,
      filters.paymentMethodId,
      'All Payment Methods',
    )

    return {
      companyProfile,
      title: 'INCOME REPORT',
      subtitle: 'Interest, Processing Fee & Other Income Statement',
      generatedAt,
      metaItems: [
        { label: 'Reporting Period', value: periodLabel },
        {
          label: 'Category',
          value: categoryLabels[filters.category] || 'All Income Categories',
        },
        { label: 'Payment Method', value: methodLabel },
        { label: 'Currency', value: currencyLabel },
      ],
      executiveSummary: buildMetricsFromSummary([
        ['Interest Income', formatReportInr(summary.interestIncome || 0)],
        [
          'Processing Fee Income',
          formatReportInr(summary.processingFeeIncome || 0),
        ],
        ['Other Income', formatReportInr(summary.otherIncome || 0)],
        ['Total Income', formatReportInr(summary.totalIncome || 0)],
      ]),
      sectionTitle: 'INCOME LEDGER RECORDS',
      countLabel: 'Entries',
      columns: [
        {
          key: 'date',
          label: 'Date',
          printWidth: '14%',
          align: 'center',
          printRender: (row) => formatReportDateDDMMYYYY(row.date),
        },
        {
          key: 'category',
          label: 'Income Category',
          printWidth: '24%',
          align: 'left',
        },
        {
          key: 'amount',
          label: 'Amount',
          printWidth: '18%',
          align: 'right',
          printRender: (row) => formatReportInr(row.amount || 0),
        },
        {
          key: 'paymentMethod',
          label: 'Payment Method',
          printWidth: '20%',
          align: 'left',
        },
        {
          key: 'receivedInto',
          label: 'Received Into',
          printWidth: '24%',
          align: 'left',
        },
      ],
      rows: items,
      totalsRow: {
        totalLabel: `Total Income (${items.length})`,
        amount: formatReportInr(sumRows(items, 'amount')),
      },
      emptyMessage: 'No income records found for the selected filters.',
    }
  }

  if (reportKey === 'expenses') {
    const categoryBreakdown = Array.isArray(safeData.categoryBreakdown)
      ? safeData.categoryBreakdown
      : []
    const methodLabel = findNamedOption(
      safeData.metadata?.paymentMethods,
      filters.paymentMethodId,
      'All Payment Methods',
    )

    return {
      companyProfile,
      title: 'EXPENSE REPORT',
      subtitle: 'Operational Expenditure & Category Breakdown',
      generatedAt,
      metaItems: [
        { label: 'Reporting Period', value: periodLabel },
        {
          label: 'Expense Category',
          value:
            filters.category && filters.category !== 'all'
              ? filters.category
              : 'All Expense Categories',
        },
        { label: 'Payment Method', value: methodLabel },
        { label: 'Currency', value: currencyLabel },
      ],
      executiveSummary: buildMetricsFromSummary([
        ['Total Expenses', formatReportInr(summary.totalExpenses || 0)],
        ['Filtered Entries', String(summary.entriesCount ?? 0)],
        ['Categories', String(summary.categoryCount ?? 0)],
      ]),
      sections: [
        {
          key: 'categories',
          title: 'CATEGORY-WISE EXPENSES',
          countLabel: 'Categories',
          columns: [
            {
              key: 'category',
              label: 'Expense Category',
              printWidth: '50%',
              align: 'left',
            },
            {
              key: 'count',
              label: 'Entries',
              printWidth: '20%',
              align: 'right',
            },
            {
              key: 'amount',
              label: 'Total Amount',
              printWidth: '30%',
              align: 'right',
              printRender: (row) => formatReportInr(row.amount || 0),
            },
          ],
          rows: categoryBreakdown,
          totalsRow: {
            totalLabel: 'Category Totals',
            count: String(sumRows(categoryBreakdown, 'count')),
            amount: formatReportInr(sumRows(categoryBreakdown, 'amount')),
          },
          emptyMessage:
            'No category expenses recorded for the selected period.',
        },
        {
          key: 'records',
          title: 'EXPENSE RECORDS',
          countLabel: 'Entries',
          columns: [
            {
              key: 'date',
              label: 'Date',
              printWidth: '14%',
              align: 'center',
              printRender: (row) => formatReportDateDDMMYYYY(row.date),
            },
            {
              key: 'category',
              label: 'Expense Category',
              printWidth: '24%',
              align: 'left',
            },
            {
              key: 'amount',
              label: 'Amount',
              printWidth: '18%',
              align: 'right',
              printRender: (row) => formatReportInr(row.amount || 0),
            },
            {
              key: 'paymentMethod',
              label: 'Payment Method',
              printWidth: '20%',
              align: 'left',
            },
            {
              key: 'paidFrom',
              label: 'Paid From',
              printWidth: '24%',
              align: 'left',
            },
          ],
          rows: items,
          totalsRow: {
            totalLabel: `Total Expenses (${items.length})`,
            amount: formatReportInr(sumRows(items, 'amount')),
          },
          emptyMessage: 'No expense entries match the selected filters.',
        },
      ],
    }
  }

  if (reportKey === 'profit-loss') {
    return {
      companyProfile,
      title: 'PROFIT & LOSS REPORT',
      subtitle: 'Monthly Income vs. Expenditure Statement',
      generatedAt,
      metaItems: [
        { label: 'Reporting Period', value: periodLabel },
        { label: 'Currency', value: currencyLabel },
      ],
      executiveSummary: buildMetricsFromSummary([
        [
          'Total Interest Income',
          formatReportInr(summary.totalInterestIncome || 0),
        ],
        [
          'Processing Fee Income',
          formatReportInr(summary.processingFeeIncome || 0),
        ],
        ['Other Income', formatReportInr(summary.otherIncome || 0)],
        ['Total Expenses', formatReportInr(summary.totalExpenses || 0)],
        ['Net Profit / Loss', formatReportInr(summary.netProfitLoss || 0)],
      ]),
      sectionTitle: 'MONTHLY BREAKDOWN',
      countLabel: 'Months',
      columns: [
        { key: 'monthLabel', label: 'Month', printWidth: '16%', align: 'left' },
        {
          key: 'interestIncome',
          label: 'Interest Income',
          printWidth: '14%',
          align: 'right',
          printRender: (row) => formatReportInr(row.interestIncome || 0),
        },
        {
          key: 'processingFeeIncome',
          label: 'Processing Fees',
          printWidth: '14%',
          align: 'right',
          printRender: (row) => formatReportInr(row.processingFeeIncome || 0),
        },
        {
          key: 'otherIncome',
          label: 'Other Income',
          printWidth: '13%',
          align: 'right',
          printRender: (row) => formatReportInr(row.otherIncome || 0),
        },
        {
          key: 'totalIncome',
          label: 'Total Income',
          printWidth: '14%',
          align: 'right',
          printRender: (row) => formatReportInr(row.totalIncome || 0),
        },
        {
          key: 'totalExpenses',
          label: 'Total Expenses',
          printWidth: '14%',
          align: 'right',
          printRender: (row) => formatReportInr(row.totalExpenses || 0),
        },
        {
          key: 'netProfitLoss',
          label: 'Net Profit / Loss',
          printWidth: '15%',
          align: 'right',
          printRender: (row) => formatReportInr(row.netProfitLoss || 0),
        },
      ],
      rows: items,
      totalsRow: {
        totalLabel: `Totals (${items.length} Months)`,
        interestIncome: formatReportInr(sumRows(items, 'interestIncome')),
        processingFeeIncome: formatReportInr(
          sumRows(items, 'processingFeeIncome'),
        ),
        otherIncome: formatReportInr(sumRows(items, 'otherIncome')),
        totalIncome: formatReportInr(sumRows(items, 'totalIncome')),
        totalExpenses: formatReportInr(sumRows(items, 'totalExpenses')),
        netProfitLoss: formatReportInr(sumRows(items, 'netProfitLoss')),
      },
      emptyMessage:
        'No income or expense entries recorded for the selected period.',
    }
  }

  // customers
  const collectorLabel = findNamedOption(
    safeData.metadata?.collectors,
    filters.collectorId,
    'All Collectors',
    'fullName',
  )
  return {
    companyProfile,
    title: 'CUSTOMER PORTFOLIO REPORT',
    subtitle: 'Borrower Exposure & Account Summary',
    generatedAt,
    metaItems: [
      { label: 'Reporting Period', value: periodLabel },
      {
        label: 'Customer Status',
        value:
          filters.status && filters.status !== 'all'
            ? filters.status
            : 'All Statuses',
      },
      { label: 'Collector', value: collectorLabel },
      { label: 'Currency', value: currencyLabel },
    ],
    executiveSummary: buildMetricsFromSummary([
      ['Total Customers', String(summary.totalCustomers ?? 0)],
      ['Active Borrowers', String(summary.activeBorrowers ?? 0)],
      [
        'Customers with Active Loans',
        String(summary.customersWithActiveLoans ?? 0),
      ],
      [
        'Customers with Closed Loans',
        String(summary.customersWithClosedLoans ?? 0),
      ],
    ]),
    sectionTitle: 'CUSTOMER BORROWING REGISTER',
    countLabel: 'Customers',
    columns: [
      {
        key: 'customerName',
        label: 'Customer Name',
        printWidth: '24%',
        align: 'left',
      },
      {
        key: 'mobileNumber',
        label: 'Mobile Number',
        printWidth: '16%',
        align: 'center',
      },
      {
        key: 'totalLoans',
        label: 'Total Loans',
        printWidth: '12%',
        align: 'right',
      },
      {
        key: 'totalBorrowed',
        label: 'Total Borrowed',
        printWidth: '17%',
        align: 'right',
        printRender: (row) => formatReportInr(row.totalBorrowed || 0),
      },
      {
        key: 'outstandingBalance',
        label: 'Outstanding Balance',
        printWidth: '18%',
        align: 'right',
        printRender: (row) => formatReportInr(row.outstandingBalance || 0),
      },
      {
        key: 'customerStatus',
        label: 'Customer Status',
        printWidth: '13%',
        align: 'center',
      },
    ],
    rows: items,
    totalsRow: {
      totalLabel: `Totals (${items.length} Customers)`,
      totalLoans: String(sumRows(items, 'totalLoans')),
      totalBorrowed: formatReportInr(sumRows(items, 'totalBorrowed')),
      outstandingBalance: formatReportInr(sumRows(items, 'outstandingBalance')),
    },
    emptyMessage: 'No customer records found for the selected filters.',
  }
}
