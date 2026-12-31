import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'

import { buildReportPrintProps } from '../src/utils/reportPrintConfig.js'

const SRC_ROOT = path.resolve('src')

const ALL_REPORT_PAGE_FILES = [
  'pages/reports/LoanReportPage.jsx',
  'pages/reports/CollectionReportPage.jsx',
  'pages/reports/PendingOverdueReportPage.jsx',
  'pages/reports/CollectorPerformanceReportPage.jsx',
  'pages/reports/IncomeReportPage.jsx',
  'pages/reports/ExpenseReportPage.jsx',
  'pages/reports/ProfitLossReportPage.jsx',
  'pages/reports/CustomerReportPage.jsx',
]

test('1. buildReportPrintProps generates branded A4 print payloads for all 8 reports without hardcoded tenant branding', () => {
  const tenantProfile = {
    companyName: 'Apex Microfinance Ltd',
    branchName: 'Madurai South',
    address: '88 West Masi Street, Madurai',
    mobileNumber: '9842100000',
    email: 'reports@apexmicro.example',
    logoDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  }

  const samples = [
    [
      'loans',
      {
        companyProfile: tenantProfile,
        generatedAt: '31-12-2026, 12:15',
        dateRange: { dateFrom: '2026-12-01', dateTo: '2026-12-31' },
        metadata: { loanTypes: [{ id: 1, name: 'Personal Loan' }] },
        summary: {
          totalLoans: 1,
          activeLoans: 1,
          closedLoans: 0,
          rejectedLoans: 0,
          disbursedAmount: 50000,
          outstandingPrincipal: 40000,
        },
        items: [
          {
            id: 1,
            loanCode: 'LN-0001',
            customerName: 'Karthik S',
            loanType: 'Personal Loan',
            loanAmount: 50000,
            disbursedDate: '2026-12-05',
            loanStatus: 'Active',
            outstandingBalance: 40000,
          },
        ],
      },
      { loanTypeId: '1', status: 'Active' },
      'LOAN PORTFOLIO REPORT',
    ],
    [
      'collections',
      {
        companyProfile: tenantProfile,
        generatedAt: '31-12-2026, 12:15',
        viewType: 'daily',
        dateRange: { dateFrom: '2026-12-31', dateTo: '2026-12-31' },
        metadata: { collectors: [], paymentMethods: [] },
        summary: {
          totalDue: 10000,
          totalCollected: 5000,
          pendingAmount: 5000,
          collectionCount: 1,
        },
        items: [
          {
            id: 11,
            paymentDate: '2026-12-31',
            customerName: 'Karthik S',
            loanCode: 'LN-0001',
            installmentNumber: 2,
            amountCollected: 5000,
            paymentMethod: 'Cash',
            collectorName: 'Arun Collector',
          },
        ],
      },
      { viewType: 'daily' },
      'COLLECTION REPORT — DAILY COLLECTION',
    ],
    [
      'pending-overdue',
      {
        companyProfile: tenantProfile,
        generatedAt: '31-12-2026, 12:15',
        metadata: { collectors: [] },
        summary: {
          totalPendingAmount: 4500,
          totalOverdueAmount: 4500,
          pendingInstallments: 0,
          overdueInstallments: 1,
        },
        items: [
          {
            id: 22,
            customerName: 'Priya R',
            mobileNumber: '9876543210',
            loanCode: 'LN-0002',
            dueDate: '2026-12-20',
            statusKind: 'Overdue',
            daysOverdue: 11,
            outstandingAmount: 4500,
            assignedCollectorName: 'Arun Collector',
          },
        ],
      },
      { statusType: 'all', collectorId: 'all' },
      'PENDING & OVERDUE REPORT',
    ],
    [
      'collector-performance',
      {
        companyProfile: tenantProfile,
        generatedAt: '31-12-2026, 12:15',
        selectedCollectorId: 9,
        metadata: { collectors: [{ id: 9, fullName: 'Arun Collector' }] },
        summary: {
          assignedCustomers: 12,
          assignedActiveLoans: 15,
          totalAmountDue: 30000,
          totalAmountCollected: 20000,
          pendingCollection: 10000,
          overdueCollection: 2500,
        },
        items: [
          {
            collectorId: 9,
            collectorName: 'Arun Collector',
            assignedCustomers: 12,
            assignedActiveLoans: 15,
            totalAmountDue: 30000,
            totalAmountCollected: 20000,
            pendingCollection: 10000,
            overdueCollection: 2500,
          },
        ],
        detailRecords: [
          {
            id: 30,
            paymentDate: '2026-12-30',
            customerName: 'Karthik S',
            loanCode: 'LN-0001',
            installmentNumber: 1,
            amountCollected: 20000,
            paymentMethod: 'UPI',
          },
        ],
      },
      { collectorId: '9' },
      'COLLECTOR PERFORMANCE REPORT',
    ],
    [
      'income',
      {
        companyProfile: tenantProfile,
        generatedAt: '31-12-2026, 12:15',
        metadata: { paymentMethods: [] },
        summary: {
          interestIncome: 1200,
          processingFeeIncome: 500,
          otherIncome: 0,
          totalIncome: 1700,
        },
        items: [
          {
            id: 41,
            date: '2026-12-10',
            category: 'Interest Income',
            amount: 1200,
            paymentMethod: 'Cash',
            receivedInto: 'Cash Drawer',
          },
        ],
      },
      { category: 'all', paymentMethodId: 'all' },
      'INCOME REPORT',
    ],
    [
      'expenses',
      {
        companyProfile: tenantProfile,
        generatedAt: '31-12-2026, 12:15',
        metadata: { paymentMethods: [] },
        summary: { totalExpenses: 800, entriesCount: 1, categoryCount: 1 },
        categoryBreakdown: [{ category: 'Office Rent', count: 1, amount: 800 }],
        items: [
          {
            id: 51,
            date: '2026-12-11',
            category: 'Office Rent',
            amount: 800,
            paymentMethod: 'Bank',
            paidFrom: 'Main Bank',
          },
        ],
      },
      { category: 'all', paymentMethodId: 'all' },
      'EXPENSE REPORT',
    ],
    [
      'profit-loss',
      {
        companyProfile: tenantProfile,
        generatedAt: '31-12-2026, 12:15',
        summary: {
          totalInterestIncome: 1200,
          processingFeeIncome: 500,
          otherIncome: 0,
          totalExpenses: 800,
          netProfitLoss: 900,
        },
        items: [
          {
            monthKey: '2026-12',
            monthLabel: 'Dec 2026',
            interestIncome: 1200,
            processingFeeIncome: 500,
            otherIncome: 0,
            totalIncome: 1700,
            totalExpenses: 800,
            netProfitLoss: 900,
          },
        ],
      },
      {},
      'PROFIT & LOSS REPORT',
    ],
    [
      'customers',
      {
        companyProfile: tenantProfile,
        generatedAt: '31-12-2026, 12:15',
        metadata: { collectors: [] },
        summary: {
          totalCustomers: 1,
          activeBorrowers: 1,
          customersWithActiveLoans: 1,
          customersWithClosedLoans: 0,
        },
        items: [
          {
            id: 1,
            customerName: 'Karthik S',
            mobileNumber: '9876500001',
            totalLoans: 1,
            totalBorrowed: 50000,
            outstandingBalance: 40000,
            customerStatus: 'Active',
          },
        ],
      },
      { status: 'all', collectorId: 'all' },
      'CUSTOMER PORTFOLIO REPORT',
    ],
  ]

  for (const [key, data, filters, expectedTitle] of samples) {
    const props = buildReportPrintProps(key, data, filters)
    assert.equal(props.title, expectedTitle)
    assert.equal(props.companyProfile.companyName, 'Apex Microfinance Ltd')
    assert.equal(props.companyProfile.branchName, 'Madurai South')
    assert.equal(props.generatedAt, '31-12-2026, 12:15')
    assert.ok(props.metaItems.length >= 2)
    assert.ok(props.executiveSummary.length >= 3)
    assert.equal(JSON.stringify(props).includes('CrackOne'), false)

    if (key === 'expenses' || key === 'collector-performance') {
      assert.equal(props.sections.length, 2, `${key} should print 2 sections`)
      assert.ok(props.sections[0].totalsRow)
      assert.ok(props.sections[1].totalsRow)
    } else {
      assert.ok(props.columns.length >= 5)
      assert.ok(props.rows.length === 1)
      assert.ok(props.totalsRow)
    }
  }
})

test('2. All 8 report pages use unified ReportPrintDocument + useReportPrint and CSS preserves A4 landscape print rules', async () => {
  for (const relPath of ALL_REPORT_PAGE_FILES) {
    const src = await fs.readFile(path.join(SRC_ROOT, relPath), 'utf8')
    assert.ok(
      src.includes('ReportPrintDocument'),
      `${relPath} must import and render ReportPrintDocument`
    )
    assert.ok(
      src.includes('useReportPrint'),
      `${relPath} must use useReportPrint hook`
    )
    assert.ok(
      src.includes('onPrint={handlePrint}') &&
        src.includes('printContent={<ReportPrintDocument'),
      `${relPath} must wire printContent and onPrint into ReportPageShell`
    )
    assert.equal(src.includes('CrackOne'), false)
  }

  const indexCss = await fs.readFile(path.join(SRC_ROOT, 'index.css'), 'utf8')
  assert.ok(indexCss.includes('@page loan-portfolio-landscape'))
  assert.ok(indexCss.includes('size: A4 landscape;'))
  assert.ok(indexCss.includes('@bottom-left'))
  assert.ok(indexCss.includes('Confidential'))
  assert.ok(indexCss.includes('@bottom-right'))
  assert.ok(indexCss.includes('"Page " counter(page) " of " counter(pages)'))
  assert.ok(indexCss.includes('.loan-portfolio-print-sheet'))
  assert.ok(indexCss.includes('.print-masthead-table > thead'))
  assert.ok(indexCss.includes('.print-register-table thead'))
  assert.ok(indexCss.includes('display: table-header-group;'))

  const printDocSrc = await fs.readFile(
    path.join(SRC_ROOT, 'components/reports/ReportPrintDocument.jsx'),
    'utf8'
  )
  assert.ok(printDocSrc.includes('print-masthead-table'))
  assert.ok(printDocSrc.includes('print-register-table'))
  assert.ok(printDocSrc.includes('buildPrintTotalsCells'))
  assert.equal(printDocSrc.includes('CrackOne'), false)
})
