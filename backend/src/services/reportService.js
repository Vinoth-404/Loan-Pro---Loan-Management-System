const companyModel = require('../models/companyModel');
const reportModel = require('../models/reportModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const systemSettingsModel = require('../models/systemSettingsModel');
const { buildExcelXml, buildPdfBuffer } = require('../utils/reportExporter');
const { normalizeCompanyId } = require('../utils/tenantScope');
const { AppError } = require('../utils/validation');

function getTodayYmd() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const REPORT_CATALOG = [
  {
    key: 'loans',
    title: 'Loan Reports',
    path: '/dashboard/reports/loans',
    collectorAllowed: false,
  },
  {
    key: 'collections',
    title: 'Collection Reports',
    path: '/dashboard/reports/collections',
    collectorAllowed: true,
  },
  {
    key: 'pending-overdue',
    title: 'Pending & Overdue Reports',
    path: '/dashboard/reports/pending-overdue',
    collectorAllowed: true,
  },
  {
    key: 'income',
    title: 'Income Reports',
    path: '/dashboard/reports/income',
    collectorAllowed: false,
  },
  {
    key: 'expenses',
    title: 'Expense Reports',
    path: '/dashboard/reports/expenses',
    collectorAllowed: false,
  },
  {
    key: 'profit-loss',
    title: 'Profit & Loss Reports',
    path: '/dashboard/reports/profit-loss',
    collectorAllowed: false,
  },
  {
    key: 'customers',
    title: 'Customer Reports',
    path: '/dashboard/reports/customers',
    collectorAllowed: true,
  },
  {
    key: 'collector-performance',
    title: 'Collector Performance Reports',
    path: '/dashboard/reports/collector-performance',
    collectorAllowed: true,
  },
];

const REPORT_BY_KEY = new Map(REPORT_CATALOG.map((r) => [r.key, r]));

function formatUtcYmd(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function resolveFinancialYearBounds(year, month, financialYear = 'April - March') {
  const startMonthMap = {
    'January - December': 1,
    'April - March': 4,
    'July - June': 7,
    'October - September': 10,
  };
  const startMonth = startMonthMap[financialYear] || 4;
  if (startMonth === 1) {
    return { dateFrom: `${year}-01-01`, dateTo: `${year}-12-31` };
  }
  const fyStartYear = month >= startMonth ? year : year - 1;
  const endMonth = startMonth - 1;
  const endYear = fyStartYear + 1;
  const endLastDay = new Date(Date.UTC(endYear, endMonth, 0));
  return {
    dateFrom: `${fyStartYear}-${String(startMonth).padStart(2, '0')}-01`,
    dateTo: formatUtcYmd(endLastDay),
  };
}

function resolveDateRange(
  { preset = 'all', dateFrom = '', dateTo = '', financialYear = 'April - March' },
  todayYmd
) {
  const cleanPreset = String(preset || 'all').trim().toLowerCase();
  const [y, m, d] = todayYmd.split('-').map(Number);

  if (cleanPreset === 'today') {
    return { preset: 'today', dateFrom: todayYmd, dateTo: todayYmd };
  }
  if (cleanPreset === 'week') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dow = dt.getUTCDay();
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    return {
      preset: 'week',
      dateFrom: formatUtcYmd(new Date(Date.UTC(y, m - 1, d + diffToMon))),
      dateTo: formatUtcYmd(new Date(Date.UTC(y, m - 1, d + diffToMon + 6))),
    };
  }
  if (cleanPreset === 'month') {
    return {
      preset: 'month',
      dateFrom: formatUtcYmd(new Date(Date.UTC(y, m - 1, 1))),
      dateTo: formatUtcYmd(new Date(Date.UTC(y, m, 0))),
    };
  }
  if (cleanPreset === 'year') {
    return {
      preset: 'year',
      ...resolveFinancialYearBounds(y, m, financialYear),
    };
  }
  if (cleanPreset === 'all' && !dateFrom && !dateTo) {
    return { preset: 'all', dateFrom: '', dateTo: '' };
  }

  const df = String(dateFrom || '').trim();
  const dtStr = String(dateTo || '').trim();
  if (df && !/^\d{4}-\d{2}-\d{2}$/.test(df)) {
    throw new AppError('Invalid From Date format (expected YYYY-MM-DD).', 400);
  }
  if (dtStr && !/^\d{4}-\d{2}-\d{2}$/.test(dtStr)) {
    throw new AppError('Invalid To Date format (expected YYYY-MM-DD).', 400);
  }
  if (df && dtStr && df > dtStr) {
    throw new AppError('From Date cannot be later than To Date.', 400);
  }
  return {
    preset: cleanPreset === 'custom' || df || dtStr ? 'custom' : 'all',
    dateFrom: df,
    dateTo: dtStr,
  };
}

function assertReportAccess(reportKey, auth) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }
  if (auth.role === 'Customer') {
    throw new AppError('Customers cannot access operational reports.', 403);
  }
  const def = REPORT_BY_KEY.get(reportKey);
  if (!def) {
    throw new AppError(`Unknown report type "${reportKey}".`, 404);
  }
  if (auth.role === 'Collector' && !def.collectorAllowed) {
    throw new AppError(
      `Access denied. Collectors cannot access ${def.title}.`,
      403
    );
  }
  return def;
}

async function getActorReportPermissions(auth) {
  const companyId = normalizeCompanyId(auth?.companyId);
  const canExport =
    auth.role === 'Admin'
      ? true
      : await rolePermissionModel.hasRolePermission(
          auth.role,
          'reports.export',
          undefined,
          companyId
        );
  return {
    canView: true,
    canExport,
  };
}

async function getCatalog(auth) {
  if (auth.role === 'Customer') {
    throw new AppError('Customers cannot access operational reports.', 403);
  }
  const permissions = await getActorReportPermissions(auth);
  const reports =
    auth.role === 'Collector'
      ? REPORT_CATALOG.filter((r) => r.collectorAllowed)
      : REPORT_CATALOG;

  return { reports, permissions };
}

function formatMoneyString(value, currency = 'INR') {
  const cleanCurrency = currency || 'INR';
  const locale = cleanCurrency === 'INR' ? 'en-IN' : 'en-US';
  return `${cleanCurrency} ${Number(value || 0).toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

async function getReport(reportKey, query = {}, auth, { forExport = false } = {}) {
  const def = assertReportAccess(reportKey, auth);
  const companyId = normalizeCompanyId(auth?.companyId);
  const [permissions, businessSettings] = await Promise.all([
    getActorReportPermissions(auth),
    systemSettingsModel.getBusinessSettings(undefined, companyId),
  ]);
  const today = getTodayYmd();

  // Default collection view window if no preset is supplied
  let requestedPreset = query.preset;
  if (
    reportKey === 'collections' &&
    !requestedPreset &&
    !query.dateFrom &&
    !query.dateTo
  ) {
    const vt = String(query.viewType || 'daily').toLowerCase();
    requestedPreset = vt === 'weekly' ? 'week' : vt === 'monthly' ? 'month' : 'today';
  }

  const dateRange = resolveDateRange(
    {
      preset: requestedPreset || 'all',
      dateFrom: query.dateFrom || '',
      dateTo: query.dateTo || '',
      financialYear: businessSettings.financialYear,
    },
    today
  );

  const scopeCollectorId = auth.role === 'Collector' ? auth.userId : null;
  const page = forExport ? 1 : Math.max(1, Number(query.page) || 1);
  const limit = forExport ? 10000 : Math.min(Math.max(1, Number(query.limit) || 20), 100);

  let data;
  if (reportKey === 'loans') {
    data = await reportModel.getLoanReportData({
      companyId,
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      loanTypeId: String(query.loanTypeId || 'all'),
      status: String(query.status || 'all'),
      collectorId: String(query.collectorId || 'all'),
      scopeCollectorId,
      page,
      limit,
    });
  } else if (reportKey === 'collections') {
    data = await reportModel.getCollectionReportData({
      companyId,
      frequency: String(query.frequency || 'all'),
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      collectorId: String(query.collectorId || 'all'),
      paymentMethodId: String(query.paymentMethodId || 'all'),
      scopeCollectorId,
      page,
      limit,
    });
    data.viewType = String(query.viewType || 'daily').toLowerCase();
  } else if (reportKey === 'pending-overdue') {
    data = await reportModel.getPendingOverdueReportData({
      companyId,
      statusType: String(query.statusType || 'all'),
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      collectorId: String(query.collectorId || 'all'),
      scopeCollectorId,
      today,
      page,
      limit,
    });
  } else if (reportKey === 'income') {
    data = await reportModel.getIncomeReportData({
      companyId,
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      category: String(query.category || 'all'),
      paymentMethodId: String(query.paymentMethodId || 'all'),
      page,
      limit,
    });
  } else if (reportKey === 'expenses') {
    data = await reportModel.getExpenseReportData({
      companyId,
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      category: String(query.category || 'all'),
      paymentMethodId: String(query.paymentMethodId || 'all'),
      page,
      limit,
    });
  } else if (reportKey === 'profit-loss') {
    data = await reportModel.getProfitLossReportData({
      companyId,
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
    });
  } else if (reportKey === 'customers') {
    data = await reportModel.getCustomerReportData({
      companyId,
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      status: String(query.status || 'all'),
      collectorId: String(query.collectorId || 'all'),
      scopeCollectorId,
      page,
      limit,
    });
  } else if (reportKey === 'collector-performance') {
    data = await reportModel.getCollectorPerformanceReportData({
      companyId,
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      selectedCollectorId: String(query.collectorId || 'all'),
      scopeCollectorId,
      today,
      page,
      limit,
    });
  }

  return {
    report: def,
    dateRange,
    permissions,
    businessSettings,
    ...data,
  };
}

function buildExportDescriptor(reportKey, result) {
  const s = result.summary || {};
  const fmtMoney = (val) => formatMoneyString(val, result.businessSettings?.currency);

  switch (reportKey) {
    case 'loans':
      return {
        summaryPairs: [
          { label: 'Total Loans', value: s.totalLoans },
          { label: 'Active Loans', value: s.activeLoans },
          { label: 'Closed Loans', value: s.closedLoans },
          { label: 'Rejected Loans', value: s.rejectedLoans },
          { label: 'Disbursed Amount', value: fmtMoney(s.disbursedAmount) },
          { label: 'Outstanding Principal', value: fmtMoney(s.outstandingPrincipal) },
        ],
        columns: [
          { key: 'loanCode', label: 'Loan ID' },
          { key: 'customerName', label: 'Customer Name' },
          { key: 'loanType', label: 'Loan Type' },
          { key: 'loanAmount', label: 'Loan Amount' },
          { key: 'disbursedDate', label: 'Disbursed Date' },
          { key: 'loanStatus', label: 'Loan Status' },
          { key: 'outstandingBalance', label: 'Outstanding Balance' },
        ],
        rows: result.items.map((r) => ({
          ...r,
          disbursedDate: r.disbursedDate || '-',
        })),
      };

    case 'collections':
      return {
        summaryPairs: [
          { label: 'Total Due', value: fmtMoney(s.totalDue) },
          { label: 'Total Collected', value: fmtMoney(s.totalCollected) },
          { label: 'Pending Amount', value: fmtMoney(s.pendingAmount) },
          { label: 'Collection Count', value: s.collectionCount },
        ],
        columns: [
          { key: 'paymentDate', label: 'Payment Date' },
          { key: 'customerName', label: 'Customer Name' },
          { key: 'loanCode', label: 'Loan ID' },
          { key: 'installmentNumber', label: 'Installment Number' },
          { key: 'amountCollected', label: 'Amount Collected' },
          { key: 'paymentMethod', label: 'Payment Method' },
          { key: 'collectorName', label: 'Collector' },
        ],
        rows: result.items,
      };

    case 'pending-overdue':
      return {
        summaryPairs: [
          { label: 'Total Pending Amount', value: fmtMoney(s.totalPendingAmount) },
          { label: 'Total Overdue Amount', value: fmtMoney(s.totalOverdueAmount) },
          { label: 'Pending Installments', value: s.pendingInstallments },
          { label: 'Overdue Installments', value: s.overdueInstallments },
        ],
        columns: [
          { key: 'customerName', label: 'Customer Name' },
          { key: 'mobileNumber', label: 'Mobile Number' },
          { key: 'loanCode', label: 'Loan ID' },
          { key: 'dueDate', label: 'Due Date' },
          { key: 'daysOverdueLabel', label: 'Days Overdue' },
          { key: 'outstandingAmount', label: 'Outstanding Amount' },
          { key: 'assignedCollectorName', label: 'Assigned Collector' },
        ],
        rows: result.items.map((r) => ({
          ...r,
          daysOverdueLabel:
            r.statusKind === 'Overdue' ? `${r.daysOverdue} days (Overdue)` : 'Pending (0)',
        })),
      };

    case 'income':
      return {
        summaryPairs: [
          { label: 'Interest Income', value: fmtMoney(s.interestIncome) },
          { label: 'Processing Fee Income', value: fmtMoney(s.processingFeeIncome) },
          { label: 'Other Income', value: fmtMoney(s.otherIncome) },
          { label: 'Total Income', value: fmtMoney(s.totalIncome) },
        ],
        columns: [
          { key: 'date', label: 'Date' },
          { key: 'category', label: 'Income Category' },
          { key: 'amount', label: 'Amount' },
          { key: 'paymentMethod', label: 'Payment Method' },
          { key: 'receivedInto', label: 'Received Into' },
        ],
        rows: result.items,
      };

    case 'expenses':
      return {
        summaryPairs: [
          { label: 'Total Expenses', value: fmtMoney(s.totalExpenses) },
          { label: 'Entries Count', value: s.entriesCount },
        ],
        columns: [
          { key: 'date', label: 'Date' },
          { key: 'category', label: 'Expense Category' },
          { key: 'amount', label: 'Amount' },
          { key: 'paymentMethod', label: 'Payment Method' },
          { key: 'paidFrom', label: 'Paid From' },
        ],
        rows: result.items,
      };

    case 'profit-loss':
      return {
        summaryPairs: [
          { label: 'Total Interest Income', value: fmtMoney(s.totalInterestIncome) },
          { label: 'Processing Fee Income', value: fmtMoney(s.processingFeeIncome) },
          { label: 'Other Income', value: fmtMoney(s.otherIncome) },
          { label: 'Total Expenses', value: fmtMoney(s.totalExpenses) },
          { label: 'Net Profit / Loss', value: fmtMoney(s.netProfitLoss) },
        ],
        columns: [
          { key: 'monthLabel', label: 'Month' },
          { key: 'interestIncome', label: 'Interest Income' },
          { key: 'processingFeeIncome', label: 'Processing Fees' },
          { key: 'otherIncome', label: 'Other Income' },
          { key: 'totalIncome', label: 'Total Income' },
          { key: 'totalExpenses', label: 'Total Expenses' },
          { key: 'netProfitLoss', label: 'Net Profit / Loss' },
        ],
        rows: result.items,
      };

    case 'customers':
      return {
        summaryPairs: [
          { label: 'Total Customers', value: s.totalCustomers },
          { label: 'Active Borrowers', value: s.activeBorrowers },
          { label: 'Customers with Active Loans', value: s.customersWithActiveLoans },
          { label: 'Customers with Closed Loans', value: s.customersWithClosedLoans },
        ],
        columns: [
          { key: 'customerName', label: 'Customer Name' },
          { key: 'mobileNumber', label: 'Mobile Number' },
          { key: 'totalLoans', label: 'Total Loans' },
          { key: 'totalBorrowed', label: 'Total Borrowed' },
          { key: 'outstandingBalance', label: 'Outstanding Balance' },
          { key: 'customerStatus', label: 'Customer Status' },
        ],
        rows: result.items,
      };

    case 'collector-performance':
      return {
        summaryPairs: [
          { label: 'Collectors', value: s.totalCollectors },
          { label: 'Assigned Customers', value: s.assignedCustomers },
          { label: 'Total Due', value: fmtMoney(s.totalAmountDue) },
          { label: 'Total Collected', value: fmtMoney(s.totalAmountCollected) },
          { label: 'Pending Collection', value: fmtMoney(s.pendingCollection) },
          { label: 'Overdue Collection', value: fmtMoney(s.overdueCollection) },
        ],
        columns: [
          { key: 'collectorName', label: 'Collector Name' },
          { key: 'assignedCustomers', label: 'Assigned Customers' },
          { key: 'assignedActiveLoans', label: 'Assigned Active Loans' },
          { key: 'totalAmountDue', label: 'Total Amount Due' },
          { key: 'totalAmountCollected', label: 'Total Amount Collected' },
          { key: 'pendingCollection', label: 'Pending Collection' },
          { key: 'overdueCollection', label: 'Overdue Collection' },
        ],
        rows: result.items,
      };

    default:
      throw new AppError('Unsupported report export.', 400);
  }
}

async function exportReport(reportKey, format = 'excel', query = {}, auth) {
  const cleanFormat = String(format || 'excel').trim().toLowerCase();
  if (cleanFormat !== 'excel' && cleanFormat !== 'pdf') {
    throw new AppError('Export format must be excel or pdf.', 400);
  }

  const companyId = normalizeCompanyId(auth?.companyId);
  const [result, company] = await Promise.all([
    getReport(reportKey, query, auth, { forExport: true }),
    companyId
      ? companyModel.findCompanyById(companyId)
      : companyModel.findPrimaryCompany(),
  ]);

  const descriptor = buildExportDescriptor(reportKey, result);
  const companyName = company?.company_name || 'Loan Pro Management';
  const generatedAt = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const dateLabel =
    result.dateRange.dateFrom || result.dateRange.dateTo
      ? `${result.dateRange.dateFrom || '...'} to ${result.dateRange.dateTo || '...'}`
      : 'All Dates';
  const filterParts = [`Period: ${dateLabel}`];
  if (query.status && query.status !== 'all') filterParts.push(`Status: ${query.status}`);
  if (query.statusType && query.statusType !== 'all')
    filterParts.push(`Installment Type: ${query.statusType}`);
  if (query.category && query.category !== 'all')
    filterParts.push(`Category: ${query.category}`);

  const baseName = `${reportKey}-report-${getTodayYmd()}`;

  if (cleanFormat === 'excel') {
    const buffer = buildExcelXml({
      title: result.report.title,
      companyName,
      generatedAt,
      filterSummary: filterParts.join(' | '),
      summaryPairs: descriptor.summaryPairs,
      columns: descriptor.columns,
      rows: descriptor.rows,
    });
    return {
      filename: `${baseName}.xls`,
      mimeType: 'application/vnd.ms-excel; charset=utf-8',
      buffer,
    };
  }

  const buffer = buildPdfBuffer({
    title: result.report.title,
    companyName,
    generatedAt,
    filterSummary: filterParts.join(' | '),
    summaryPairs: descriptor.summaryPairs,
    columns: descriptor.columns,
    rows: descriptor.rows,
  });
  return {
    filename: `${baseName}.pdf`,
    mimeType: 'application/pdf',
    buffer,
  };
}

module.exports = {
  REPORT_CATALOG,
  getCatalog,
  getReport,
  exportReport,
};
