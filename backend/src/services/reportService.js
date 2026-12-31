const companyModel = require('../models/companyModel');
const reportModel = require('../models/reportModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const systemSettingsModel = require('../models/systemSettingsModel');
const { getKolkataTodayYmd } = require('../utils/kolkataTime');
const { buildExcelXml, buildPdfBuffer } = require('../utils/reportExporter');
const { normalizeCompanyId } = require('../utils/tenantScope');
const { AppError } = require('../utils/validation');

function getTodayYmd() {
  return getKolkataTodayYmd();
}

function formatDateDDMMYYYY(rawValue) {
  if (!rawValue) return '-';
  const str = String(rawValue).trim();
  const ymdMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymdMatch) {
    return `${ymdMatch[3]}-${ymdMatch[2]}-${ymdMatch[1]}`;
  }
  const dt = new Date(str);
  if (Number.isNaN(dt.getTime())) return str;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const byType = Object.create(null);
  for (const p of parts) {
    if (p.type !== 'literal') byType[p.type] = p.value;
  }
  return `${byType.day}-${byType.month}-${byType.year}`;
}

function formatGeneratedTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const byType = Object.create(null);
  for (const p of parts) {
    if (p.type !== 'literal') byType[p.type] = p.value;
  }
  return `${byType.day}-${byType.month}-${byType.year}, ${byType.hour}:${byType.minute}`;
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
  const formatted = Number(value || 0).toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return cleanCurrency === 'INR' ? `₹${formatted}` : `${cleanCurrency} ${formatted}`;
}

async function getReport(reportKey, query = {}, auth, { forExport = false } = {}) {
  const def = assertReportAccess(reportKey, auth);
  const companyId = normalizeCompanyId(auth?.companyId);
  const [permissions, businessSettings, company] = await Promise.all([
    getActorReportPermissions(auth),
    systemSettingsModel.getBusinessSettings(undefined, companyId),
    companyId
      ? companyModel.findCompanyWithLogo(companyId)
      : companyModel.findPrimaryCompanyWithLogo(),
  ]);
  const companyProfile = {
    id: company?.id || null,
    companyName: company?.company_name || 'Loan Pro Management',
    branchName: company?.branch_name || '',
    address: company?.address || '',
    mobileNumber: company?.mobile_number || '',
    email: company?.email || '',
    logoDataUrl: company?.logo_data || '',
  };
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
    companyProfile,
    generatedAt: formatGeneratedTimestamp(),
    ...data,
  };
}

function buildFilterMetaItems(reportKey, result, query = {}) {
  const currencyCode = result.businessSettings?.currency || 'INR';
  const currencyLabel = currencyCode === 'INR' ? 'INR (₹)' : currencyCode;
  const dateLabel =
    result.dateRange?.dateFrom || result.dateRange?.dateTo
      ? `${result.dateRange.dateFrom ? formatDateDDMMYYYY(result.dateRange.dateFrom) : 'Start'} to ${result.dateRange.dateTo ? formatDateDDMMYYYY(result.dateRange.dateTo) : 'Present'}`
      : 'All Dates';

  const meta = [{ label: 'Reporting Period', value: dateLabel }];
  const findCollectorLabel = (id) => {
    if (!id || id === 'all') return 'All Collectors';
    if (id === 'unassigned') return 'Unassigned';
    const match = result.metadata?.collectors?.find(
      (c) => String(c.id) === String(id)
    );
    return match?.fullName || `Collector #${id}`;
  };
  const findMethodLabel = (id) => {
    if (!id || id === 'all') return 'All Methods';
    const match = result.metadata?.paymentMethods?.find(
      (pm) => String(pm.id) === String(id)
    );
    return match?.name || `Method #${id}`;
  };

  if (reportKey === 'loans') {
    const loanTypeLabel =
      query.loanTypeId && query.loanTypeId !== 'all'
        ? result.metadata?.loanTypes?.find(
            (lt) => String(lt.id) === String(query.loanTypeId)
          )?.name || `Type #${query.loanTypeId}`
        : 'All Loan Types';
    meta.push(
      { label: 'Loan Type', value: loanTypeLabel },
      {
        label: 'Loan Status',
        value: query.status && query.status !== 'all' ? query.status : 'All Statuses',
      }
    );
  } else if (reportKey === 'collections') {
    const viewLabels = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
    meta.push(
      { label: 'View', value: viewLabels[result.viewType] || 'Daily' },
      { label: 'Payment Method', value: findMethodLabel(query.paymentMethodId) },
      { label: 'Collector', value: findCollectorLabel(query.collectorId) }
    );
  } else if (reportKey === 'pending-overdue') {
    const typeLabels = {
      all: 'Pending & Overdue',
      pending: 'Pending Only',
      overdue: 'Overdue Only',
    };
    meta.push(
      {
        label: 'Installment Type',
        value: typeLabels[query.statusType] || 'Pending & Overdue',
      },
      { label: 'Collector', value: findCollectorLabel(query.collectorId) }
    );
  } else if (reportKey === 'income') {
    const catLabels = {
      all: 'All Categories',
      interest: 'Interest Income',
      processing_fee: 'Processing Fee Income',
      other: 'Other Income',
    };
    meta.push(
      { label: 'Category', value: catLabels[query.category] || 'All Categories' },
      { label: 'Payment Method', value: findMethodLabel(query.paymentMethodId) }
    );
  } else if (reportKey === 'expenses') {
    meta.push(
      {
        label: 'Category',
        value:
          query.category && query.category !== 'all'
            ? query.category
            : 'All Categories',
      },
      { label: 'Payment Method', value: findMethodLabel(query.paymentMethodId) }
    );
  } else if (reportKey === 'customers') {
    meta.push(
      {
        label: 'Customer Status',
        value: query.status && query.status !== 'all' ? query.status : 'All Statuses',
      },
      { label: 'Collector', value: findCollectorLabel(query.collectorId) }
    );
  } else if (reportKey === 'collector-performance') {
    meta.push({
      label: 'Collector',
      value: findCollectorLabel(result.selectedCollectorId || query.collectorId),
    });
  }

  meta.push({ label: 'Currency', value: currencyLabel });
  return { meta, dateLabel };
}

function buildExportDescriptor(reportKey, result, query = {}) {
  const s = result.summary || {};
  const fmtMoney = (val) => formatMoneyString(val, result.businessSettings?.currency);
  const { meta: metaItems } = buildFilterMetaItems(reportKey, result, query);

  switch (reportKey) {
    case 'loans': {
      const totalLoanPrincipal = result.items.reduce(
        (acc, r) => acc + Number(r.loanAmount || 0),
        0
      );
      const totalDisbursed = result.items.reduce(
        (acc, r) => acc + Number(r.disbursedAmount || 0),
        0
      );
      const totalOutstanding = result.items.reduce(
        (acc, r) => acc + Number(r.outstandingBalance || 0),
        0
      );
      const columns = [
        { key: 'loanCode', label: 'Loan ID', width: 68, align: 'left', bold: true },
        { key: 'customerName', label: 'Customer Name', width: 135, align: 'left', bold: true },
        { key: 'loanType', label: 'Loan Type', width: 90, align: 'left' },
        {
          key: 'loanAmountFormatted',
          exportKey: 'loanAmountFormatted',
          excelKey: 'loanAmount',
          label: 'Loan Amount',
          width: 96,
          align: 'right',
          bold: true,
        },
        {
          key: 'disbursedDateFormatted',
          exportKey: 'disbursedDateFormatted',
          excelKey: 'disbursedDate',
          label: 'Disbursed Date',
          width: 78,
          align: 'center',
        },
        { key: 'loanStatus', label: 'Loan Status', width: 85, align: 'center', bold: true },
        {
          key: 'outstandingBalanceFormatted',
          exportKey: 'outstandingBalanceFormatted',
          excelKey: 'outstandingBalance',
          label: 'Outstanding Balance',
          width: 108,
          align: 'right',
          bold: true,
        },
      ];
      const rows = result.items.map((r) => ({
        ...r,
        loanAmountFormatted: fmtMoney(r.loanAmount),
        disbursedDate: r.disbursedDate || '-',
        disbursedDateFormatted: formatDateDDMMYYYY(r.disbursedDate),
        outstandingBalanceFormatted: fmtMoney(r.outstandingBalance),
      }));
      return {
        title: 'LOAN PORTFOLIO REPORT',
        subtitle: 'Portfolio Exposure & Principal Statement',
        metaItems,
        summaryPairs: [
          { label: 'Total Loans', value: String(s.totalLoans ?? 0) },
          { label: 'Active Loans', value: String(s.activeLoans ?? 0) },
          { label: 'Closed Loans', value: String(s.closedLoans ?? 0) },
          { label: 'Rejected Loans', value: String(s.rejectedLoans ?? 0) },
          { label: 'Disbursed Amount', value: fmtMoney(s.disbursedAmount) },
          { label: 'Outstanding Principal', value: fmtMoney(s.outstandingPrincipal) },
        ],
        columns,
        rows,
        sections: [
          {
            sectionTitle: 'DETAILED LOAN REGISTER',
            countLabel: `Total Loans in Scope: ${rows.length}`,
            columns,
            rows,
            emptyMessage: 'No loan records match the selected reporting criteria.',
            totalsRow:
              rows.length > 0
                ? {
                    totalLabel: `Portfolio Totals (${rows.length} ${rows.length === 1 ? 'Loan' : 'Loans'})`,
                    loanAmountFormatted: fmtMoney(totalLoanPrincipal),
                    outstandingBalanceFormatted: fmtMoney(totalOutstanding),
                    disbursedAmountFormatted: fmtMoney(totalDisbursed),
                  }
                : null,
          },
        ],
      };
    }

    case 'collections': {
      const totalCollectedInRows = result.items.reduce(
        (acc, r) => acc + Number(r.amountCollected || 0),
        0
      );
      const viewTitleMap = {
        daily: 'Daily Collection',
        weekly: 'Weekly Collection',
        monthly: 'Monthly Collection',
      };
      const viewLabel = viewTitleMap[result.viewType] || 'Daily Collection';
      const columns = [
        {
          key: 'paymentDateFormatted',
          exportKey: 'paymentDateFormatted',
          excelKey: 'paymentDate',
          label: 'Payment Date',
          width: 82,
          align: 'center',
        },
        { key: 'customerName', label: 'Customer Name', width: 145, align: 'left', bold: true },
        { key: 'loanCode', label: 'Loan ID', width: 82, align: 'left', bold: true },
        {
          key: 'installmentLabel',
          exportKey: 'installmentLabel',
          excelKey: 'installmentNumber',
          label: 'Installment Number',
          width: 76,
          align: 'center',
        },
        {
          key: 'amountCollectedFormatted',
          exportKey: 'amountCollectedFormatted',
          excelKey: 'amountCollected',
          label: 'Amount Collected',
          width: 112,
          align: 'right',
          bold: true,
        },
        { key: 'paymentMethod', label: 'Payment Method', width: 96, align: 'center' },
        { key: 'collectorName', label: 'Collector', width: 120, align: 'left' },
      ];
      const rows = result.items.map((r) => ({
        ...r,
        paymentDateFormatted: formatDateDDMMYYYY(r.paymentDate),
        installmentLabel: `#${r.installmentNumber}`,
        amountCollectedFormatted: fmtMoney(r.amountCollected),
      }));
      return {
        title: 'COLLECTION REPORT',
        subtitle: `${viewLabel} Repayment Statement`,
        metaItems,
        summaryPairs: [
          { label: 'Total Due', value: fmtMoney(s.totalDue) },
          { label: 'Total Collected', value: fmtMoney(s.totalCollected) },
          { label: 'Pending Amount', value: fmtMoney(s.pendingAmount) },
          { label: 'Collection Count', value: String(s.collectionCount ?? 0) },
        ],
        columns,
        rows,
        sections: [
          {
            sectionTitle: 'COLLECTION TRANSACTIONS',
            countLabel: `Total Collections in Scope: ${rows.length}`,
            columns,
            rows,
            emptyMessage: 'No collections match the selected filters.',
            totalsRow:
              rows.length > 0
                ? {
                    totalLabel: `Collection Totals (${rows.length} ${rows.length === 1 ? 'Receipt' : 'Receipts'})`,
                    amountCollectedFormatted: fmtMoney(totalCollectedInRows),
                  }
                : null,
          },
        ],
      };
    }

    case 'pending-overdue': {
      const totalOutstandingInRows = result.items.reduce(
        (acc, r) => acc + Number(r.outstandingAmount || 0),
        0
      );
      const columns = [
        { key: 'customerName', label: 'Customer Name', width: 130, align: 'left', bold: true },
        { key: 'mobileNumber', label: 'Mobile Number', width: 88, align: 'center' },
        { key: 'loanCode', label: 'Loan ID', width: 78, align: 'left', bold: true },
        {
          key: 'dueDateFormatted',
          exportKey: 'dueDateFormatted',
          excelKey: 'dueDate',
          label: 'Due Date',
          width: 78,
          align: 'center',
        },
        { key: 'daysOverdueLabel', label: 'Days Overdue', width: 102, align: 'center', bold: true },
        {
          key: 'outstandingAmountFormatted',
          exportKey: 'outstandingAmountFormatted',
          excelKey: 'outstandingAmount',
          label: 'Outstanding Amount',
          width: 112,
          align: 'right',
          bold: true,
        },
        { key: 'assignedCollectorName', label: 'Assigned Collector', width: 122, align: 'left' },
      ];
      const rows = result.items.map((r) => ({
        ...r,
        dueDateFormatted: formatDateDDMMYYYY(r.dueDate),
        daysOverdueLabel:
          r.statusKind === 'Overdue' ? `${r.daysOverdue} days (Overdue)` : 'Pending (0)',
        outstandingAmountFormatted: fmtMoney(r.outstandingAmount),
      }));
      return {
        title: 'PENDING & OVERDUE REPORT',
        subtitle: 'Installment Receivables & Delinquency Aging',
        metaItems,
        summaryPairs: [
          { label: 'Total Pending Amount', value: fmtMoney(s.totalPendingAmount) },
          { label: 'Total Overdue Amount', value: fmtMoney(s.totalOverdueAmount) },
          { label: 'Pending Installments', value: String(s.pendingInstallments ?? 0) },
          { label: 'Overdue Installments', value: String(s.overdueInstallments ?? 0) },
        ],
        columns,
        rows,
        sections: [
          {
            sectionTitle: 'PENDING & OVERDUE INSTALLMENTS',
            countLabel: `Total Installments in Scope: ${rows.length}`,
            columns,
            rows,
            emptyMessage: 'No pending or overdue installments found.',
            totalsRow:
              rows.length > 0
                ? {
                    totalLabel: `Receivables Totals (${rows.length} ${rows.length === 1 ? 'Installment' : 'Installments'})`,
                    outstandingAmountFormatted: fmtMoney(totalOutstandingInRows),
                  }
                : null,
          },
        ],
      };
    }

    case 'income': {
      const totalIncomeInRows = result.items.reduce(
        (acc, r) => acc + Number(r.amount || 0),
        0
      );
      const columns = [
        {
          key: 'dateFormatted',
          exportKey: 'dateFormatted',
          excelKey: 'date',
          label: 'Date',
          width: 96,
          align: 'center',
        },
        { key: 'category', label: 'Income Category', width: 190, align: 'left', bold: true },
        {
          key: 'amountFormatted',
          exportKey: 'amountFormatted',
          excelKey: 'amount',
          label: 'Amount',
          width: 130,
          align: 'right',
          bold: true,
        },
        { key: 'paymentMethod', label: 'Payment Method', width: 130, align: 'center' },
        { key: 'receivedInto', label: 'Received Into', width: 160, align: 'left' },
      ];
      const rows = result.items.map((r) => ({
        ...r,
        dateFormatted: formatDateDDMMYYYY(r.date),
        amountFormatted: fmtMoney(r.amount),
      }));
      return {
        title: 'INCOME REPORT',
        subtitle: 'Revenue Breakdown & Receipt Ledger',
        metaItems,
        summaryPairs: [
          { label: 'Interest Income', value: fmtMoney(s.interestIncome) },
          { label: 'Processing Fee Income', value: fmtMoney(s.processingFeeIncome) },
          { label: 'Other Income', value: fmtMoney(s.otherIncome) },
          { label: 'Total Income', value: fmtMoney(s.totalIncome) },
        ],
        columns,
        rows,
        sections: [
          {
            sectionTitle: 'INCOME LEDGER ENTRIES',
            countLabel: `Total Entries in Scope: ${rows.length}`,
            columns,
            rows,
            emptyMessage: 'No income records found for the selected filters.',
            totalsRow:
              rows.length > 0
                ? {
                    totalLabel: `Total Income (${rows.length} ${rows.length === 1 ? 'Entry' : 'Entries'})`,
                    amountFormatted: fmtMoney(totalIncomeInRows),
                  }
                : null,
          },
        ],
      };
    }

    case 'expenses': {
      const categoryBreakdown = Array.isArray(result.categoryBreakdown)
        ? result.categoryBreakdown
        : [];
      const totalCategoryAmt = categoryBreakdown.reduce(
        (acc, r) => acc + Number(r.amount || 0),
        0
      );
      const totalExpenseAmt = result.items.reduce(
        (acc, r) => acc + Number(r.amount || 0),
        0
      );
      const categoryColumns = [
        { key: 'category', label: 'Expense Category', width: 340, align: 'left', bold: true },
        { key: 'count', label: 'Entries', width: 140, align: 'center' },
        {
          key: 'amountFormatted',
          exportKey: 'amountFormatted',
          excelKey: 'amount',
          label: 'Total Amount',
          width: 220,
          align: 'right',
          bold: true,
        },
      ];
      const categoryRows = categoryBreakdown.map((r) => ({
        ...r,
        amountFormatted: fmtMoney(r.amount),
      }));
      const columns = [
        {
          key: 'dateFormatted',
          exportKey: 'dateFormatted',
          excelKey: 'date',
          label: 'Date',
          width: 96,
          align: 'center',
        },
        { key: 'category', label: 'Expense Category', width: 190, align: 'left', bold: true },
        {
          key: 'amountFormatted',
          exportKey: 'amountFormatted',
          excelKey: 'amount',
          label: 'Amount',
          width: 130,
          align: 'right',
          bold: true,
        },
        { key: 'paymentMethod', label: 'Payment Method', width: 130, align: 'center' },
        { key: 'paidFrom', label: 'Paid From', width: 160, align: 'left' },
      ];
      const rows = result.items.map((r) => ({
        ...r,
        dateFormatted: formatDateDDMMYYYY(r.date),
        amountFormatted: fmtMoney(r.amount),
      }));
      return {
        title: 'EXPENSE REPORT',
        subtitle: 'Operating Disbursement & Category Breakdown',
        metaItems,
        summaryPairs: [
          { label: 'Total Expenses', value: fmtMoney(s.totalExpenses) },
          { label: 'Filtered Entries', value: String(s.entriesCount ?? 0) },
          { label: 'Categories', value: String(s.categoryCount ?? categoryBreakdown.length) },
        ],
        columns,
        rows,
        sections: [
          {
            sectionTitle: 'CATEGORY-WISE EXPENSES',
            countLabel: `Total Categories: ${categoryRows.length}`,
            columns: categoryColumns,
            rows: categoryRows,
            emptyMessage: 'No category expenses recorded for the selected period.',
            totalsRow:
              categoryRows.length > 0
                ? {
                    totalLabel: `Category Totals (${categoryRows.length})`,
                    amountFormatted: fmtMoney(totalCategoryAmt),
                  }
                : null,
          },
          {
            sectionTitle: 'EXPENSE RECORDS',
            countLabel: `Total Entries in Scope: ${rows.length}`,
            columns,
            rows,
            emptyMessage: 'No expense entries match the selected filters.',
            totalsRow:
              rows.length > 0
                ? {
                    totalLabel: `Total Expenses (${rows.length} ${rows.length === 1 ? 'Entry' : 'Entries'})`,
                    amountFormatted: fmtMoney(totalExpenseAmt),
                  }
                : null,
          },
        ],
      };
    }

    case 'profit-loss': {
      const sumInterest = result.items.reduce((a, r) => a + Number(r.interestIncome || 0), 0);
      const sumFees = result.items.reduce((a, r) => a + Number(r.processingFeeIncome || 0), 0);
      const sumOther = result.items.reduce((a, r) => a + Number(r.otherIncome || 0), 0);
      const sumInc = result.items.reduce((a, r) => a + Number(r.totalIncome || 0), 0);
      const sumExp = result.items.reduce((a, r) => a + Number(r.totalExpenses || 0), 0);
      const sumNet = result.items.reduce((a, r) => a + Number(r.netProfitLoss || 0), 0);
      const columns = [
        { key: 'monthLabel', label: 'Month', width: 105, align: 'left', bold: true },
        {
          key: 'interestIncomeFormatted',
          exportKey: 'interestIncomeFormatted',
          excelKey: 'interestIncome',
          label: 'Interest Income',
          width: 105,
          align: 'right',
        },
        {
          key: 'processingFeeIncomeFormatted',
          exportKey: 'processingFeeIncomeFormatted',
          excelKey: 'processingFeeIncome',
          label: 'Processing Fees',
          width: 105,
          align: 'right',
        },
        {
          key: 'otherIncomeFormatted',
          exportKey: 'otherIncomeFormatted',
          excelKey: 'otherIncome',
          label: 'Other Income',
          width: 105,
          align: 'right',
        },
        {
          key: 'totalIncomeFormatted',
          exportKey: 'totalIncomeFormatted',
          excelKey: 'totalIncome',
          label: 'Total Income',
          width: 110,
          align: 'right',
          bold: true,
        },
        {
          key: 'totalExpensesFormatted',
          exportKey: 'totalExpensesFormatted',
          excelKey: 'totalExpenses',
          label: 'Total Expenses',
          width: 110,
          align: 'right',
        },
        {
          key: 'netProfitLossFormatted',
          exportKey: 'netProfitLossFormatted',
          excelKey: 'netProfitLoss',
          label: 'Net Profit / Loss',
          width: 120,
          align: 'right',
          bold: true,
        },
      ];
      const rows = result.items.map((r) => ({
        ...r,
        interestIncomeFormatted: fmtMoney(r.interestIncome),
        processingFeeIncomeFormatted: fmtMoney(r.processingFeeIncome),
        otherIncomeFormatted: fmtMoney(r.otherIncome),
        totalIncomeFormatted: fmtMoney(r.totalIncome),
        totalExpensesFormatted: fmtMoney(r.totalExpenses),
        netProfitLossFormatted: fmtMoney(r.netProfitLoss),
      }));
      return {
        title: 'PROFIT & LOSS REPORT',
        subtitle: 'Monthly Revenue, Expense & Net Income Statement',
        metaItems,
        summaryPairs: [
          { label: 'Total Interest Income', value: fmtMoney(s.totalInterestIncome) },
          { label: 'Processing Fee Income', value: fmtMoney(s.processingFeeIncome) },
          { label: 'Other Income', value: fmtMoney(s.otherIncome) },
          { label: 'Total Expenses', value: fmtMoney(s.totalExpenses) },
          { label: 'Net Profit / Loss', value: fmtMoney(s.netProfitLoss) },
        ],
        columns,
        rows,
        sections: [
          {
            sectionTitle: 'MONTHLY BREAKDOWN',
            countLabel: `Months in Scope: ${rows.length}`,
            columns,
            rows,
            emptyMessage: 'No income or expense entries recorded for the selected period.',
            totalsRow:
              rows.length > 0
                ? {
                    totalLabel: `Period Totals (${rows.length} ${rows.length === 1 ? 'Month' : 'Months'})`,
                    interestIncomeFormatted: fmtMoney(sumInterest),
                    processingFeeIncomeFormatted: fmtMoney(sumFees),
                    otherIncomeFormatted: fmtMoney(sumOther),
                    totalIncomeFormatted: fmtMoney(sumInc),
                    totalExpensesFormatted: fmtMoney(sumExp),
                    netProfitLossFormatted: fmtMoney(sumNet),
                  }
                : null,
          },
        ],
      };
    }

    case 'customers': {
      const sumLoans = result.items.reduce((a, r) => a + Number(r.totalLoans || 0), 0);
      const sumBorrowed = result.items.reduce((a, r) => a + Number(r.totalBorrowed || 0), 0);
      const sumOutstanding = result.items.reduce(
        (a, r) => a + Number(r.outstandingBalance || 0),
        0
      );
      const columns = [
        { key: 'customerName', label: 'Customer Name', width: 170, align: 'left', bold: true },
        { key: 'mobileNumber', label: 'Mobile Number', width: 100, align: 'center' },
        { key: 'totalLoans', label: 'Total Loans', width: 85, align: 'center' },
        {
          key: 'totalBorrowedFormatted',
          exportKey: 'totalBorrowedFormatted',
          excelKey: 'totalBorrowed',
          label: 'Total Borrowed',
          width: 130,
          align: 'right',
          bold: true,
        },
        {
          key: 'outstandingBalanceFormatted',
          exportKey: 'outstandingBalanceFormatted',
          excelKey: 'outstandingBalance',
          label: 'Outstanding Balance',
          width: 135,
          align: 'right',
          bold: true,
        },
        { key: 'customerStatus', label: 'Customer Status', width: 95, align: 'center', bold: true },
      ];
      const rows = result.items.map((r) => ({
        ...r,
        totalBorrowedFormatted: fmtMoney(r.totalBorrowed),
        outstandingBalanceFormatted: fmtMoney(r.outstandingBalance),
      }));
      return {
        title: 'CUSTOMER REPORT',
        subtitle: 'Borrower Portfolio & Exposure Summary',
        metaItems,
        summaryPairs: [
          { label: 'Total Customers', value: String(s.totalCustomers ?? 0) },
          { label: 'Active Borrowers', value: String(s.activeBorrowers ?? 0) },
          {
            label: 'Customers with Active Loans',
            value: String(s.customersWithActiveLoans ?? 0),
          },
          {
            label: 'Customers with Closed Loans',
            value: String(s.customersWithClosedLoans ?? 0),
          },
        ],
        columns,
        rows,
        sections: [
          {
            sectionTitle: 'CUSTOMER PORTFOLIO REGISTER',
            countLabel: `Total Customers in Scope: ${rows.length}`,
            columns,
            rows,
            emptyMessage: 'No customer records found for the selected filters.',
            totalsRow:
              rows.length > 0
                ? {
                    totalLabel: `Portfolio Totals (${rows.length} ${rows.length === 1 ? 'Customer' : 'Customers'})`,
                    totalLoans: String(sumLoans),
                    totalBorrowedFormatted: fmtMoney(sumBorrowed),
                    outstandingBalanceFormatted: fmtMoney(sumOutstanding),
                  }
                : null,
          },
        ],
      };
    }

    case 'collector-performance': {
      const sumCust = result.items.reduce((a, r) => a + Number(r.assignedCustomers || 0), 0);
      const sumLoans = result.items.reduce(
        (a, r) => a + Number(r.assignedActiveLoans || 0),
        0
      );
      const sumDue = result.items.reduce((a, r) => a + Number(r.totalAmountDue || 0), 0);
      const sumCol = result.items.reduce(
        (a, r) => a + Number(r.totalAmountCollected || 0),
        0
      );
      const sumPending = result.items.reduce(
        (a, r) => a + Number(r.pendingCollection || 0),
        0
      );
      const sumOverdue = result.items.reduce(
        (a, r) => a + Number(r.overdueCollection || 0),
        0
      );
      const columns = [
        { key: 'collectorName', label: 'Collector Name', width: 135, align: 'left', bold: true },
        { key: 'assignedCustomers', label: 'Assigned Customers', width: 82, align: 'center' },
        { key: 'assignedActiveLoans', label: 'Assigned Active Loans', width: 84, align: 'center' },
        {
          key: 'totalAmountDueFormatted',
          exportKey: 'totalAmountDueFormatted',
          excelKey: 'totalAmountDue',
          label: 'Total Amount Due',
          width: 112,
          align: 'right',
        },
        {
          key: 'totalAmountCollectedFormatted',
          exportKey: 'totalAmountCollectedFormatted',
          excelKey: 'totalAmountCollected',
          label: 'Total Amount Collected',
          width: 116,
          align: 'right',
          bold: true,
        },
        {
          key: 'pendingCollectionFormatted',
          exportKey: 'pendingCollectionFormatted',
          excelKey: 'pendingCollection',
          label: 'Pending Collection',
          width: 108,
          align: 'right',
        },
        {
          key: 'overdueCollectionFormatted',
          exportKey: 'overdueCollectionFormatted',
          excelKey: 'overdueCollection',
          label: 'Overdue Collection',
          width: 108,
          align: 'right',
        },
      ];
      const rows = result.items.map((r) => ({
        ...r,
        totalAmountDueFormatted: fmtMoney(r.totalAmountDue),
        totalAmountCollectedFormatted: fmtMoney(r.totalAmountCollected),
        pendingCollectionFormatted: fmtMoney(r.pendingCollection),
        overdueCollectionFormatted: fmtMoney(r.overdueCollection),
      }));

      const sections = [
        {
          sectionTitle: 'COLLECTOR PERFORMANCE SUMMARY',
          countLabel: `Total Collectors in Scope: ${rows.length}`,
          columns,
          rows,
          emptyMessage: 'No collector records found.',
          totalsRow:
            rows.length > 0
              ? {
                  totalLabel: `Team Totals (${rows.length} ${rows.length === 1 ? 'Collector' : 'Collectors'})`,
                  assignedCustomers: String(sumCust),
                  assignedActiveLoans: String(sumLoans),
                  totalAmountDueFormatted: fmtMoney(sumDue),
                  totalAmountCollectedFormatted: fmtMoney(sumCol),
                  pendingCollectionFormatted: fmtMoney(sumPending),
                  overdueCollectionFormatted: fmtMoney(sumOverdue),
                }
              : null,
        },
      ];

      if (result.selectedCollectorId && Array.isArray(result.detailRecords)) {
        const detailSum = result.detailRecords.reduce(
          (a, r) => a + Number(r.amountCollected || 0),
          0
        );
        const detailColumns = [
          {
            key: 'paymentDateFormatted',
            exportKey: 'paymentDateFormatted',
            excelKey: 'paymentDate',
            label: 'Payment Date',
            width: 96,
            align: 'center',
          },
          { key: 'customerName', label: 'Customer Name', width: 170, align: 'left', bold: true },
          { key: 'loanCode', label: 'Loan ID', width: 105, align: 'left', bold: true },
          {
            key: 'installmentLabel',
            exportKey: 'installmentLabel',
            excelKey: 'installmentNumber',
            label: 'Installment Number',
            width: 96,
            align: 'center',
          },
          {
            key: 'amountCollectedFormatted',
            exportKey: 'amountCollectedFormatted',
            excelKey: 'amountCollected',
            label: 'Amount Collected',
            width: 145,
            align: 'right',
            bold: true,
          },
          { key: 'paymentMethod', label: 'Payment Method', width: 120, align: 'center' },
        ];
        const detailRows = result.detailRecords.map((r) => ({
          ...r,
          paymentDateFormatted: formatDateDDMMYYYY(r.paymentDate),
          installmentLabel: `#${r.installmentNumber}`,
          amountCollectedFormatted: fmtMoney(r.amountCollected),
        }));
        sections.push({
          sectionTitle: 'DETAILED COLLECTION RECORDS',
          countLabel: `Total Receipts: ${detailRows.length}`,
          columns: detailColumns,
          rows: detailRows,
          emptyMessage: 'No collection records for this collector in the selected period.',
          totalsRow:
            detailRows.length > 0
              ? {
                  totalLabel: `Collector Receipt Totals (${detailRows.length})`,
                  amountCollectedFormatted: fmtMoney(detailSum),
                }
              : null,
        });
      }

      return {
        title: 'COLLECTOR PERFORMANCE REPORT',
        subtitle: 'Field Collection Efficiency & Portfolio Summary',
        metaItems,
        summaryPairs: [
          { label: 'Assigned Customers', value: String(s.assignedCustomers ?? 0) },
          { label: 'Assigned Active Loans', value: String(s.assignedActiveLoans ?? 0) },
          { label: 'Total Amount Due', value: fmtMoney(s.totalAmountDue) },
          { label: 'Total Amount Collected', value: fmtMoney(s.totalAmountCollected) },
          { label: 'Pending Collection', value: fmtMoney(s.pendingCollection) },
          { label: 'Overdue Collection', value: fmtMoney(s.overdueCollection) },
        ],
        columns,
        rows,
        sections,
      };
    }

    default:
      throw new AppError('Unsupported report export.', 400);
  }
}

async function exportReport(reportKey, format = 'excel', query = {}, auth) {
  const cleanFormat = String(format || 'excel').trim().toLowerCase();
  if (cleanFormat !== 'excel' && cleanFormat !== 'pdf') {
    throw new AppError('Export format must be excel or pdf.', 400);
  }

  const result = await getReport(reportKey, query, auth, { forExport: true });

  const descriptor = buildExportDescriptor(reportKey, result, query);
  const companyProfile = result.companyProfile || {
    companyName: 'Loan Pro Management',
    branchName: '',
    address: '',
    mobileNumber: '',
    email: '',
    logoDataUrl: '',
  };
  const companyName = companyProfile.companyName || 'Loan Pro Management';
  const generatedAt = result.generatedAt || formatGeneratedTimestamp();
  const filterSummary = descriptor.metaItems
    .map((item) => `${item.label}: ${item.value}`)
    .join(' | ');

  const baseName = `${reportKey}-report-${getTodayYmd()}`;

  if (cleanFormat === 'excel') {
    const buffer = buildExcelXml({
      title: result.report.title,
      companyName,
      branchName: companyProfile.branchName || '',
      generatedAt,
      filterSummary,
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
    title: descriptor.title,
    subtitle: descriptor.subtitle,
    companyProfile,
    companyName,
    generatedAt,
    filterSummary,
    metaItems: descriptor.metaItems,
    summaryPairs: descriptor.summaryPairs,
    columns: descriptor.columns,
    rows: descriptor.rows,
    sections: descriptor.sections,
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
