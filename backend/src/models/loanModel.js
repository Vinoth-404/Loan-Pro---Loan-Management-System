const { pool } = require('../config/db');
const { decryptDocumentNumber } = require('../utils/kycCrypto');
const { buildCompanyWhereClause, normalizeCompanyId } = require('../utils/tenantScope');
const systemSettingsModel = require('./systemSettingsModel');

function formatDateOnly(val) {
  if (!val) return '';
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

function toPaise(amount) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function computeLoanBalances(row) {
  const totalPayableFromRow = toPaise(row.total_payable);
  const totalPayableFromSchedule = toPaise(row.schedule_total_due);
  const principalPaise = toPaise(row.principal_amount);
  const totalPayablePaise =
    totalPayableFromRow > 0
      ? totalPayableFromRow
      : totalPayableFromSchedule > 0
        ? totalPayableFromSchedule
        : principalPaise;

  const hasCollectionRows = Number(row.collection_row_count || 0) > 0;
  const collectedPaidPaise = hasCollectionRows
    ? Math.max(0, toPaise(row.collected_paid_amount))
    : Math.max(0, toPaise(row.total_paid));

  let outstandingPaise = 0;
  if (row.status !== 'Rejected' && row.status !== 'Cancelled') {
    outstandingPaise = Math.max(0, totalPayablePaise - collectedPaidPaise);
  }

  return {
    totalPayable: Number((totalPayablePaise / 100).toFixed(2)),
    totalPaid: Number((collectedPaidPaise / 100).toFixed(2)),
    outstandingAmount: Number((outstandingPaise / 100).toFixed(2)),
  };
}

function mapLoanSummaryRow(row) {
  const balances = computeLoanBalances(row);
  return {
    id: row.id,
    companyId: row.company_id || null,
    loanCode: row.loan_code,
    customerId: row.customer_id,
    customerCode: row.customer_code,
    customerName: row.customer_name,
    customerMobile: row.customer_mobile,
    customerKycStatus: row.customer_kyc_status,
    loanTypeId: row.loan_type_id,
    loanTypeName: row.loan_type_name || '',
    interestTypeId: row.interest_type_id || null,
    interestTypeName: row.interest_type_name || row.interest_calculation_type,
    repaymentFrequencyId: row.repayment_frequency_id,
    repaymentFrequencyName:
      row.repayment_frequency_name || row.repayment_frequency_code,
    repaymentFrequencyCode: row.repayment_frequency_code,
    assignedCollectorId: row.assigned_collector_id || null,
    assignedCollectorName: row.collector_name || '',
    assignedCollectorUsername: row.collector_username || '',
    principalAmount: Number(row.principal_amount),
    interestType: row.interest_calculation_type,
    interestRate: Number(row.interest_rate),
    interestRatePeriod: row.interest_rate_period,
    loanTenure: Number(row.loan_tenure),
    numberOfInstallments: Number(row.number_of_installments),
    loanStartDate: formatDateOnly(row.loan_start_date),
    firstRepaymentDate: formatDateOnly(row.first_repayment_date),
    maturityDate: formatDateOnly(row.maturity_date),
    totalInterest: Number(row.total_interest),
    totalPayable: balances.totalPayable,
    installmentAmount: Number(row.installment_amount),
    totalPaid: balances.totalPaid,
    pendingAmount: balances.outstandingAmount,
    outstandingAmount: balances.outstandingAmount,
    overdueAmount: Number(row.overdue_amount),
    penaltyAmount: Number(row.penalty_amount),
    status: row.status,
    createdById: row.created_by,
    createdByName: row.created_by_name || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLoanDetailRow(row) {
  return {
    ...mapLoanSummaryRow(row),
    customerAccountStatus: row.customer_account_status || '',
    customerUserId: row.customer_user_id,
    assignedCollectorMobile: row.collector_mobile || '',
    preferredDisbursementMethodId: row.preferred_disbursement_method_id || null,
    preferredDisbursementMethodName: row.preferred_method_name || '',
    processingFeeType: row.processing_fee_type,
    processingFeeRate: Number(row.processing_fee_rate),
    processingFeeAmount: Number(row.processing_fee_amount),
    lateFeeType: row.late_fee_type,
    lateFeeValue: Number(row.late_fee_value),
    guarantorModeSnapshot: row.guarantor_mode_snapshot,
    rejectionReason: row.rejection_reason || '',
    cancellationReason: row.cancellation_reason || '',
    remarks: row.remarks || '',
    submittedById: row.submitted_by || null,
    submittedByName: row.submitted_by_name || '',
    submittedAt: row.submitted_at || null,
    approvedById: row.approved_by || null,
    approvedByName: row.approved_by_name || '',
    approvedAt: row.approved_at || null,
    rejectedById: row.rejected_by || null,
    rejectedByName: row.rejected_by_name || '',
    rejectedAt: row.rejected_at || null,
    cancelledById: row.cancelled_by || null,
    cancelledByName: row.cancelled_by_name || '',
    cancelledAt: row.cancelled_at || null,
    disbursedAt: row.disbursed_at || null,
    activatedAt: row.activated_at || null,
    termsLockedAt: row.terms_locked_at || null,
    updatedByName: row.updated_by_name || '',
  };
}

const LOAN_SELECT_SQL = `
  SELECT
    l.*,
    c.user_id AS customer_user_id,
    c.customer_code,
    c.kyc_status AS customer_kyc_status,
    cu.full_name AS customer_name,
    cu.mobile_number AS customer_mobile,
    cu.status AS customer_account_status,
    mlt.name AS loan_type_name,
    mit.name AS interest_type_name,
    mrf.name AS repayment_frequency_name,
    mpm.name AS preferred_method_name,
    col.full_name AS collector_name,
    col.username AS collector_username,
    col.mobile_number AS collector_mobile,
    cr.full_name AS created_by_name,
    up.full_name AS updated_by_name,
    sub.full_name AS submitted_by_name,
    app.full_name AS approved_by_name,
    rej.full_name AS rejected_by_name,
    can.full_name AS cancelled_by_name
  FROM loans l
  INNER JOIN customers c ON l.customer_id = c.id
  INNER JOIN users cu ON c.user_id = cu.id
  INNER JOIN master_loan_types mlt ON l.loan_type_id = mlt.id
  LEFT JOIN master_interest_types mit ON l.interest_type_id = mit.id
  INNER JOIN master_repayment_frequencies mrf ON l.repayment_frequency_id = mrf.id
  LEFT JOIN master_payment_methods mpm ON l.preferred_disbursement_method_id = mpm.id
  LEFT JOIN users col ON l.assigned_collector_id = col.id
  INNER JOIN users cr ON l.created_by = cr.id
  LEFT JOIN users up ON l.updated_by = up.id
  LEFT JOIN users sub ON l.submitted_by = sub.id
  LEFT JOIN users app ON l.approved_by = app.id
  LEFT JOIN users rej ON l.rejected_by = rej.id
  LEFT JOIN users can ON l.cancelled_by = can.id
`;

async function attachLoanAggregateFields(rows, conn = pool) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const loanIds = rows.map((r) => r.id);
  const [[schedRows], [colRows]] = await Promise.all([
    conn.query(
      `SELECT loan_id, COALESCE(SUM(total_due), 0) AS schedule_total_due
       FROM loan_repayment_schedules
       WHERE loan_id IN (?)
       GROUP BY loan_id`,
      [loanIds]
    ),
    conn.query(
      `SELECT loan_id, COALESCE(SUM(amount_paid), 0) AS collected_paid_amount, COUNT(*) AS collection_row_count
       FROM collections
       WHERE loan_id IN (?)
       GROUP BY loan_id`,
      [loanIds]
    ),
  ]);

  const schedMap = new Map(schedRows.map((s) => [s.loan_id, Number(s.schedule_total_due || 0)]));
  const colMap = new Map(colRows.map((c) => [c.loan_id, c]));

  return rows.map((row) => {
    const colAgg = colMap.get(row.id);
    return {
      ...row,
      schedule_total_due: schedMap.get(row.id) || 0,
      collected_paid_amount: colAgg ? Number(colAgg.collected_paid_amount || 0) : 0,
      collection_row_count: colAgg ? Number(colAgg.collection_row_count || 0) : 0,
    };
  });
}

async function listLoans(
  {
    search = '',
    loanTypeId = 'all',
    status = 'all',
    assignedCollectorId = 'all',
    page = 1,
    limit = 15,
    collectorUserId = null,
    customerIdFilter = null,
    companyId = undefined,
  },
  conn = pool
) {
  const conditions = [];
  const params = [];

  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('l.company_id', companyId);
    conditions.push(scope.clause);
    params.push(...scope.params);
  }

  if (collectorUserId) {
    conditions.push('l.assigned_collector_id = ?');
    params.push(collectorUserId);
  }

  if (customerIdFilter) {
    conditions.push('l.customer_id = ?');
    params.push(customerIdFilter);
  }

  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(l.loan_code LIKE ? OR cu.full_name LIKE ? OR cu.mobile_number LIKE ? OR c.customer_code LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  if (loanTypeId && loanTypeId !== 'all') {
    conditions.push('l.loan_type_id = ?');
    params.push(Number(loanTypeId));
  }

  if (status && status !== 'all') {
    conditions.push('l.status = ?');
    params.push(status);
  }

  if (assignedCollectorId && assignedCollectorId !== 'all') {
    if (assignedCollectorId === 'assigned') {
      conditions.push('l.assigned_collector_id IS NOT NULL');
    } else if (assignedCollectorId === 'unassigned') {
      conditions.push('l.assigned_collector_id IS NULL');
    } else {
      const parsedColId = Number(assignedCollectorId);
      if (Number.isInteger(parsedColId) && parsedColId > 0) {
        conditions.push('l.assigned_collector_id = ?');
        params.push(parsedColId);
      }
    }
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const [countRes, rowsRes] = await Promise.all([
    conn.query(
      `SELECT COUNT(*) AS total
       FROM loans l
       INNER JOIN customers c ON l.customer_id = c.id
       INNER JOIN users cu ON c.user_id = cu.id
       ${whereSql}`,
      params
    ),
    conn.query(
      `${LOAN_SELECT_SQL}
       ${whereSql}
       ORDER BY l.created_at DESC, l.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    ),
  ]);

  const countRow = countRes[0]?.[0];
  const enrichedRows = await attachLoanAggregateFields(rowsRes[0] || [], conn);

  const total = Number(countRow?.total || 0);
  return {
    items: enrichedRows.map(mapLoanSummaryRow),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function findLoanById(
  loanId,
  { forUpdate = false, includeDecryptedGuarantor = false, companyId = undefined } = {},
  conn = pool
) {
  const lockSql = forUpdate ? ' FOR UPDATE' : '';
  const params = [loanId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('l.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `${LOAN_SELECT_SQL} WHERE l.id = ?${companyClause} LIMIT 1${lockSql}`,
    params
  );
  if (rows.length === 0) return null;

  const [
    [scheduleRows],
    [colAggRows],
    [guarantorRows],
    [collateralRows],
    [disbursementRows],
    [auditRows],
  ] = await Promise.all([
    conn.query(
      `SELECT *
       FROM loan_repayment_schedules
       WHERE loan_id = ?
       ORDER BY installment_number ASC`,
      [loanId]
    ),
    conn.query(
      `SELECT COALESCE(SUM(amount_paid), 0) AS collected_paid_amount, COUNT(*) AS collection_row_count
       FROM collections
       WHERE loan_id = ?`,
      [loanId]
    ),
    conn.query(
      `SELECT g.*, dt.name AS document_type_name, dt.code AS document_type_code
       FROM loan_guarantors g
       LEFT JOIN master_document_types dt ON g.id_document_type_id = dt.id
       WHERE g.loan_id = ?
       ORDER BY g.id ASC`,
      [loanId]
    ),
    conn.query(
      `SELECT lc.*, vu.full_name AS verified_by_name
       FROM loan_collaterals lc
       LEFT JOIN users vu ON lc.verified_by = vu.id
       WHERE lc.loan_id = ?
       ORDER BY lc.id ASC`,
      [loanId]
    ),
    conn.query(
      `SELECT ld.*, pm.name AS payment_method_name, pm.code AS payment_method_code,
              du.full_name AS disbursed_by_name
       FROM loan_disbursements ld
       INNER JOIN master_payment_methods pm ON ld.payment_method_id = pm.id
       LEFT JOIN users du ON ld.disbursed_by = du.id
       WHERE ld.loan_id = ?
       LIMIT 1`,
      [loanId]
    ),
    conn.query(
      `SELECT la.*, au.full_name AS actor_name, au.username AS actor_username, au.role AS actor_role
       FROM loan_audit_logs la
       LEFT JOIN users au ON la.actor_user_id = au.id
       WHERE la.loan_id = ?
       ORDER BY la.created_at DESC, la.id DESC
       LIMIT 100`,
      [loanId]
    ),
  ]);

  let scheduleTotalDue = 0;
  for (const s of scheduleRows) {
    scheduleTotalDue += Number(s.total_due || 0);
  }
  const colAgg = colAggRows[0] || {};
  const loan = mapLoanDetailRow({
    ...rows[0],
    schedule_total_due: scheduleTotalDue,
    collected_paid_amount: Number(colAgg.collected_paid_amount || 0),
    collection_row_count: Number(colAgg.collection_row_count || 0),
  });

  const schedule = scheduleRows.map((s) => ({
    id: s.id,
    installmentNumber: Number(s.installment_number),
    dueDate: formatDateOnly(s.due_date),
    openingPrincipal: Number(s.opening_principal),
    principalDue: Number(s.principal_due),
    interestDue: Number(s.interest_due),
    totalDue: Number(s.total_due),
    closingPrincipal: Number(s.closing_principal),
    amountPaid: Number(s.amount_paid),
    remainingAmount: Number(s.remaining_amount),
    status: s.status,
  }));

  const guarantors = guarantorRows.map((g) => ({
    id: g.id,
    fullName: g.full_name,
    mobileNumber: g.mobile_number,
    relationship: g.relationship,
    address: g.address || '',
    occupation: g.occupation || '',
    monthlyIncome:
      g.monthly_income !== null && g.monthly_income !== undefined
        ? Number(g.monthly_income)
        : null,
    idDocumentTypeId: g.id_document_type_id || null,
    idDocumentTypeName: g.document_type_name || '',
    idDocumentTypeCode: g.document_type_code || '',
    idNumberMasked: g.id_number_masked || '',
    ...(includeDecryptedGuarantor && g.id_number_encrypted
      ? { idNumberDecrypted: decryptDocumentNumber(g.id_number_encrypted) }
      : {}),
    createdAt: g.created_at,
  }));

  const collaterals = collateralRows.map((c) => ({
    id: c.id,
    loanId: c.loan_id,
    customerId: c.customer_id,
    securityType: c.security_type,
    description: c.description,
    estimatedValue: Number(c.estimated_value),
    documentName: c.document_name || '',
    mimeType: c.mime_type || '',
    fileSize: c.file_size ? Number(c.file_size) : null,
    hasDocument: Boolean(c.storage_key),
    verificationStatus: c.verification_status,
    verifiedByName: c.verified_by_name || '',
    verifiedAt: c.verified_at || null,
    createdAt: c.created_at,
  }));

  const d = disbursementRows[0];
  const disbursement = d
    ? {
        id: d.id,
        loanId: d.loan_id,
        paymentMethodId: d.payment_method_id,
        paymentMethodName: d.payment_method_name,
        paymentMethodCode: d.payment_method_code,
        disbursedAmount: Number(d.disbursed_amount),
        processingFeeDeducted: Number(d.processing_fee_deducted),
        netDisbursedAmount: Number(d.net_disbursed_amount),
        transactionReference: d.transaction_reference || '',
        disbursementDate: formatDateOnly(d.disbursement_date),
        proofFileName: d.proof_file_name || '',
        proofMimeType: d.proof_mime_type || '',
        proofFileSize: d.proof_file_size ? Number(d.proof_file_size) : null,
        hasProof: Boolean(d.proof_storage_key),
        remarks: d.remarks || '',
        disbursedByName: d.disbursed_by_name || '',
        createdAt: d.created_at,
      }
    : null;

  const auditLogs = auditRows.map((log) => {
    let details = null;
    if (log.details_json) {
      try {
        details =
          typeof log.details_json === 'string'
            ? JSON.parse(log.details_json)
            : log.details_json;
      } catch {
        details = null;
      }
    }
    return {
      id: log.id,
      eventType: log.event_type,
      previousStatus: log.previous_status || '',
      nextStatus: log.next_status || '',
      summary: log.summary,
      details,
      actorName: log.actor_name || 'System',
      actorUsername: log.actor_username || '',
      actorRole: log.actor_role || '',
      createdAt: log.created_at,
    };
  });

  const approvalEvents = new Set([
    'LOAN_CREATED',
    'SUBMITTED_FOR_APPROVAL',
    'LOAN_APPROVED',
    'LOAN_REJECTED',
    'LOAN_CANCELLED',
    'DISBURSEMENT_PENDING',
    'LOAN_DISBURSED',
    'LOAN_ACTIVATED',
  ]);
  const approvalHistory = auditLogs.filter((entry) =>
    approvalEvents.has(entry.eventType)
  );

  return {
    loan,
    schedule,
    guarantors,
    collaterals,
    disbursement,
    approvalHistory,
    auditLogs,
  };
}

async function searchCustomersForLoan(
  { search = '', limit = 20, collectorUserId = null, companyId = undefined },
  conn = pool
) {
  const conditions = [`u.status = 'Active'`];
  const params = [];

  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('c.company_id', companyId);
    conditions.push(scope.clause);
    params.push(...scope.params);
  }

  if (collectorUserId) {
    conditions.push(
      'EXISTS (SELECT 1 FROM loans l WHERE l.customer_id = c.id AND l.assigned_collector_id = ?)'
    );
    params.push(collectorUserId);
  }

  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(c.customer_code LIKE ? OR u.full_name LIKE ? OR u.mobile_number LIKE ?)'
    );
    params.push(like, like, like);
  }

  const [rows] = await conn.query(
    `SELECT
       c.id,
       c.customer_code,
       c.kyc_status,
       u.full_name,
       u.mobile_number,
       u.status AS account_status
     FROM customers c
     INNER JOIN users u ON c.user_id = u.id
     WHERE ${conditions.join(' AND ')}
     ORDER BY c.id DESC
     LIMIT ?`,
    [...params, limit]
  );

  return rows.map((r) => ({
    id: r.id,
    customerCode: r.customer_code,
    fullName: r.full_name,
    mobileNumber: r.mobile_number,
    kycStatus: r.kyc_status,
    accountStatus: r.account_status,
  }));
}

async function getLoanMetadata(conn = pool, companyId = undefined) {
  const masterScope =
    companyId !== undefined
      ? buildCompanyWhereClause('company_id', companyId)
      : { clause: '1=1', params: [] };
  const userScope =
    companyId !== undefined
      ? buildCompanyWhereClause('company_id', companyId)
      : { clause: '1=1', params: [] };

  const [
    [loanTypes],
    [interestTypes],
    [repaymentFrequencies],
    [paymentMethods],
    [documentTypes],
    [collectors],
    loanConfig,
  ] = await Promise.all([
    conn.query(
      `SELECT id, name, code, default_interest_type_id, default_repayment_frequency_id
       FROM master_loan_types
       WHERE is_active = 1 AND ${masterScope.clause}
       ORDER BY name ASC`,
      masterScope.params
    ),
    conn.query(
      `SELECT id, name, code
       FROM master_interest_types
       WHERE is_active = 1 AND ${masterScope.clause}
       ORDER BY id ASC`,
      masterScope.params
    ),
    conn.query(
      `SELECT id, name, code, interval_days
       FROM master_repayment_frequencies
       WHERE is_active = 1 AND ${masterScope.clause}
       ORDER BY COALESCE(interval_days, 999) ASC, id ASC`,
      masterScope.params
    ),
    conn.query(
      `SELECT id, name, code
       FROM master_payment_methods
       WHERE is_active = 1 AND ${masterScope.clause}
       ORDER BY id ASC`,
      masterScope.params
    ),
    conn.query(
      `SELECT id, name, code, is_mandatory
       FROM master_document_types
       WHERE is_active = 1 AND ${masterScope.clause}
       ORDER BY name ASC`,
      masterScope.params
    ),
    conn.query(
      `SELECT id, full_name, username, mobile_number
       FROM users
       WHERE role = 'Collector' AND status = 'Active' AND ${userScope.clause}
       ORDER BY full_name ASC`,
      userScope.params
    ),
    systemSettingsModel.getLoanConfiguration(
      conn,
      companyId !== undefined ? normalizeCompanyId(companyId) : null
    ),
  ]);

  return {
    loanTypes: loanTypes.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      defaultInterestTypeId: r.default_interest_type_id || null,
      defaultRepaymentFrequencyId: r.default_repayment_frequency_id || null,
    })),
    interestTypes: interestTypes.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
    })),
    repaymentFrequencies: repaymentFrequencies.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      intervalDays: r.interval_days ? Number(r.interval_days) : null,
    })),
    paymentMethods: paymentMethods.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
    })),
    documentTypes: documentTypes.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      isMandatory: Boolean(r.is_mandatory),
    })),
    collectors: collectors.map((c) => ({
      id: c.id,
      fullName: c.full_name,
      username: c.username,
      mobileNumber: c.mobile_number,
    })),
    loanConfig,
  };
}

async function createLoanRecord(data, conn) {
  const tempCode = `TMP_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const [result] = await conn.query(
    `INSERT INTO loans (
      loan_code, customer_id, company_id, loan_type_id, interest_type_id, repayment_frequency_id,
      assigned_collector_id, preferred_disbursement_method_id,
      principal_amount, interest_calculation_type, interest_rate, interest_rate_period,
      repayment_frequency_code, loan_tenure, number_of_installments,
      loan_start_date, first_repayment_date, maturity_date,
      processing_fee_type, processing_fee_rate, processing_fee_amount,
      late_fee_type, late_fee_value, guarantor_mode_snapshot,
      total_interest, total_payable, installment_amount,
      total_paid, outstanding_amount, overdue_amount, penalty_amount,
      status, remarks, submitted_by, submitted_at, created_by, updated_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.00, ?, 0.00, 0.00, ?, ?, ?, ?, ?, ?)`,
    [
      tempCode,
      data.customerId,
      normalizeCompanyId(data.companyId),
      data.loanTypeId,
      data.interestTypeId,
      data.repaymentFrequencyId,
      data.assignedCollectorId,
      data.preferredDisbursementMethodId,
      data.principalAmountDecimal,
      data.interestType,
      data.interestRateDecimal,
      data.interestRatePeriod,
      data.repaymentFrequencyCode,
      data.loanTenure,
      data.numberOfInstallments,
      data.loanStartDate,
      data.firstRepaymentDate,
      data.maturityDate,
      data.processingFeeType,
      data.processingFeeRateDecimal,
      data.processingFeeAmountDecimal,
      data.lateFeeType,
      data.lateFeeValueDecimal,
      data.guarantorModeSnapshot,
      data.totalInterestDecimal,
      data.totalPayableDecimal,
      data.installmentAmountDecimal,
      data.totalPayableDecimal,
      data.status,
      data.remarks || null,
      data.status === 'Pending Approval' ? data.createdBy : null,
      data.status === 'Pending Approval' ? new Date() : null,
      data.createdBy,
      data.createdBy,
    ]
  );

  const loanId = result.insertId;
  const loanCode = `LN-${String(loanId).padStart(5, '0')}`;
  await conn.query('UPDATE loans SET loan_code = ? WHERE id = ?', [
    loanCode,
    loanId,
  ]);
  return { loanId, loanCode };
}

async function replaceScheduleRows(loanId, installments, conn) {
  await conn.query('DELETE FROM loan_repayment_schedules WHERE loan_id = ?', [
    loanId,
  ]);

  if (!installments.length) return;

  const placeholders = installments
    .map(() => '(?, ?, ?, ?, ?, ?, ?, ?, 0.00, ?, ?)')
    .join(', ');
  const values = [];
  for (const item of installments) {
    values.push(
      loanId,
      item.installmentNumber,
      item.dueDate,
      item.openingPrincipal,
      item.principalDue,
      item.interestDue,
      item.totalDue,
      item.closingPrincipal,
      item.totalDue,
      'Upcoming'
    );
  }

  await conn.query(
    `INSERT INTO loan_repayment_schedules (
      loan_id, installment_number, due_date, opening_principal,
      principal_due, interest_due, total_due, closing_principal,
      amount_paid, remaining_amount, status
    ) VALUES ${placeholders}`,
    values
  );
}

async function replaceGuarantorRow(loanId, guarantor, actorUserId, conn) {
  await conn.query('DELETE FROM loan_guarantors WHERE loan_id = ?', [loanId]);
  if (!guarantor) return;

  await conn.query(
    `INSERT INTO loan_guarantors (
      loan_id, full_name, mobile_number, relationship, address,
      occupation, monthly_income, id_document_type_id,
      id_number_encrypted, id_number_masked, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      loanId,
      guarantor.fullName,
      guarantor.mobileNumber,
      guarantor.relationship,
      guarantor.address || null,
      guarantor.occupation || null,
      guarantor.monthlyIncome ?? null,
      guarantor.idDocumentTypeId || null,
      guarantor.idNumberEncrypted || null,
      guarantor.idNumberMasked || null,
      actorUserId,
    ]
  );
}

async function insertCollateralRow(loanId, customerId, collateral, actorUserId, conn) {
  const [result] = await conn.query(
    `INSERT INTO loan_collaterals (
      loan_id, customer_id, security_type, description, estimated_value,
      document_name, mime_type, file_size, storage_key,
      verification_status, verified_by, verified_at, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      loanId,
      customerId,
      collateral.securityType,
      collateral.description,
      collateral.estimatedValueDecimal,
      collateral.documentName || null,
      collateral.mimeType || null,
      collateral.fileSize || null,
      collateral.storageKey || null,
      collateral.verificationStatus || 'Pending',
      collateral.verificationStatus === 'Verified' ? actorUserId : null,
      collateral.verificationStatus === 'Verified' ? new Date() : null,
      actorUserId,
    ]
  );
  return result.insertId;
}

async function findCollateralById(loanId, collateralId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT * FROM loan_collaterals WHERE loan_id = ? AND id = ? LIMIT 1`,
    [loanId, collateralId]
  );
  return rows[0] || null;
}

async function findDisbursementByLoanId(loanId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT * FROM loan_disbursements WHERE loan_id = ? LIMIT 1`,
    [loanId]
  );
  return rows[0] || null;
}

async function insertAuditLog(
  {
    loanId,
    actorUserId,
    eventType,
    previousStatus = null,
    nextStatus = null,
    summary,
    details = null,
    ipAddress = null,
    userAgent = null,
  },
  conn = pool
) {
  await conn.query(
    `INSERT INTO loan_audit_logs (
      loan_id, actor_user_id, event_type, previous_status, next_status,
      summary, details_json, ip_address, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      loanId,
      actorUserId || null,
      eventType,
      previousStatus,
      nextStatus,
      String(summary).slice(0, 255),
      details ? JSON.stringify(details) : null,
      ipAddress ? String(ipAddress).slice(0, 45) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
    ]
  );
}

module.exports = {
  formatDateOnly,
  listLoans,
  findLoanById,
  searchCustomersForLoan,
  getLoanMetadata,
  createLoanRecord,
  replaceScheduleRows,
  replaceGuarantorRow,
  insertCollateralRow,
  findCollateralById,
  findDisbursementByLoanId,
  insertAuditLog,
};
