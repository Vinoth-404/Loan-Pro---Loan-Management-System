const path = require('path');
const { pool } = require('../config/db');
const accountModel = require('../models/accountModel');
const collectionModel = require('../models/collectionModel');
const collectorFieldOpsModel = require('../models/collectorFieldOpsModel');
const companyModel = require('../models/companyModel');
const customerModel = require('../models/customerModel');
const loanModel = require('../models/loanModel');
const notificationModel = require('../models/notificationModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const systemSettingsModel = require('../models/systemSettingsModel');
const { buildLoanStatementPdfBuffer } = require('../utils/customerPdfExporter');
const {
  encryptDocumentNumber,
  maskDocumentNumber,
} = require('../utils/kycCrypto');
const {
  computeLoanSchedule,
  formatPaise,
  formatScaledBigInt,
  normalizeInterestRatePeriod,
  normalizeInterestType,
  normalizeRepaymentFrequency,
  parseDecimalToScaledBigInt,
  parseYmdDate,
} = require('../utils/loanCalculator');
const {
  deletePrivateFileQuietly,
  parseValidatedUpload,
  readPrivateFile,
  savePrivateFile,
} = require('../utils/secureFileStorage');
const { AppError, normalizeIndianMobile } = require('../utils/validation');
const {
  assertSameCompany,
  buildCompanyWhereClause,
  normalizeCompanyId,
} = require('../utils/tenantScope');

const COLLATERAL_STORAGE_ROOT = path.resolve(
  __dirname,
  '../../storage/loan-collaterals'
);
const DISBURSEMENT_STORAGE_ROOT = path.resolve(
  __dirname,
  '../../storage/loan-disbursements'
);

const ALLOWED_COLLATERAL_STATUS = new Set(['Pending', 'Verified', 'Rejected']);
const ALLOWED_LATE_FEE_TYPES = new Set(['none', 'flat', 'percentage']);

function parsePositiveId(rawId, label = 'ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function trimOptional(val, maxLen = 255) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

function getTodayYmd() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const COLLECTOR_EDIT_ALLOWED_STATUSES = new Set([
  'Draft',
  'Pending Approval',
  'Approved',
  'Disbursement Pending',
  'Disbursed',
  'Active',
]);

async function resolveCollectorUser(rawCollectorId, conn = pool, companyId = undefined) {
  if (rawCollectorId === undefined || rawCollectorId === null || rawCollectorId === '') {
    return null;
  }
  const collectorId = parsePositiveId(rawCollectorId, 'Collector');
  const params = [collectorId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [[row]] = await conn.query(
    `SELECT id, full_name, username, role, status
     FROM users
     WHERE id = ?${companyClause}
     LIMIT 1`,
    params
  );
  if (!row) {
    throw new AppError('Selected Collector does not exist.', 400);
  }
  if (row.role !== 'Collector') {
    throw new AppError(
      'Only active users with the Collector role can be assigned to a loan.',
      400
    );
  }
  if (row.status !== 'Active') {
    throw new AppError(
      `Collector "${row.full_name}" is ${row.status.toLowerCase()} and cannot be assigned.`,
      400
    );
  }
  return {
    id: row.id,
    fullName: row.full_name,
    username: row.username,
    role: row.role,
  };
}

function assertLoanAccessScope(detail, auth) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }
  if (auth.companyId !== undefined) {
    assertSameCompany(detail.loan.companyId, auth.companyId, 'Loan record not found.');
  }
  if (auth.role === 'Admin') return;

  if (auth.role === 'Customer') {
    if (Number(detail.loan.customerUserId) !== Number(auth.userId)) {
      throw new AppError(
        'Access denied. You can only view your own loan accounts.',
        403
      );
    }
    return;
  }

  if (auth.role === 'Collector') {
    const uid = Number(auth.userId);
    const effectiveCollectorId = detail.loan.assignedCollectorId || null;
    if (!effectiveCollectorId || Number(effectiveCollectorId) !== uid) {
      throw new AppError(
        'Access denied. This loan is not assigned to you.',
        403
      );
    }
  }
}

async function resolveLoanTermsMasterData(payload, conn, companyId = undefined) {
  const scope =
    companyId !== undefined
      ? buildCompanyWhereClause('company_id', companyId)
      : { clause: '1=1', params: [] };

  const loanTypeId = parsePositiveId(payload?.loanTypeId, 'Loan Type');
  const [[loanTypeRow]] = await conn.query(
    `SELECT id, name, code FROM master_loan_types WHERE id = ? AND is_active = 1 AND ${scope.clause} LIMIT 1`,
    [loanTypeId, ...scope.params]
  );
  if (!loanTypeRow) {
    throw new AppError('Selected Loan Type is invalid or inactive.', 400);
  }

  const repaymentFrequencyId = parsePositiveId(
    payload?.repaymentFrequencyId,
    'Repayment Frequency'
  );
  const [[freqRow]] = await conn.query(
    `SELECT id, name, code, interval_days
     FROM master_repayment_frequencies
     WHERE id = ? AND is_active = 1 AND ${scope.clause}
     LIMIT 1`,
    [repaymentFrequencyId, ...scope.params]
  );
  if (!freqRow) {
    throw new AppError(
      'Selected Repayment Frequency is invalid or inactive.',
      400
    );
  }

  const repaymentFrequencyCode = normalizeRepaymentFrequency(
    freqRow.code || freqRow.name || freqRow.interval_days
  );

  let interestTypeRow = null;
  if (payload?.interestTypeId) {
    const interestTypeId = parsePositiveId(
      payload.interestTypeId,
      'Interest Type'
    );
    const [[row]] = await conn.query(
      `SELECT id, name, code FROM master_interest_types WHERE id = ? AND is_active = 1 AND ${scope.clause} LIMIT 1`,
      [interestTypeId, ...scope.params]
    );
    if (!row) {
      throw new AppError(
        'Selected Interest Type is invalid or inactive.',
        400
      );
    }
    interestTypeRow = row;
  } else {
    const normalizedInterest = normalizeInterestType(payload?.interestType);
    const desiredCode =
      normalizedInterest === 'Flat' ? 'FLAT' : 'REDUCING_BALANCE';
    const [[row]] = await conn.query(
      `SELECT id, name, code FROM master_interest_types WHERE code = ? AND is_active = 1 AND ${scope.clause} LIMIT 1`,
      [desiredCode, ...scope.params]
    );
    interestTypeRow = row || null;
  }

  const interestType = normalizeInterestType(
    payload?.interestType || interestTypeRow?.code || interestTypeRow?.name
  );

  let preferredDisbursementMethodId = null;
  if (payload?.preferredDisbursementMethodId) {
    preferredDisbursementMethodId = parsePositiveId(
      payload.preferredDisbursementMethodId,
      'Disbursement Method'
    );
    const [[pmRow]] = await conn.query(
      `SELECT id FROM master_payment_methods WHERE id = ? AND is_active = 1 AND ${scope.clause} LIMIT 1`,
      [preferredDisbursementMethodId, ...scope.params]
    );
    if (!pmRow) {
      throw new AppError(
        'Selected Disbursement Method is invalid or inactive.',
        400
      );
    }
  }

  return {
    loanTypeId: loanTypeRow.id,
    interestTypeId: interestTypeRow?.id || null,
    interestType,
    repaymentFrequencyId: freqRow.id,
    repaymentFrequencyCode,
    preferredDisbursementMethodId,
  };
}

async function validateGuarantorInput(rawGuarantor, guarantorMode, conn, companyId = undefined) {
  if (guarantorMode === 'not_required') {
    return null;
  }

  const g = rawGuarantor || {};
  const fullName = trimOptional(g.fullName, 120).replace(/\s+/g, ' ');
  const rawMobile = trimOptional(g.mobileNumber, 20);
  const relationship = trimOptional(g.relationship, 80);
  const address = trimOptional(g.address, 500);
  const occupation = trimOptional(g.occupation, 120);
  const rawIdDocType = g.idDocumentTypeId;
  const rawIdNum = trimOptional(g.idDocumentNumber, 80);

  const hasAnyField = Boolean(
    fullName || rawMobile || relationship || address || occupation || rawIdNum
  );

  if (guarantorMode === 'mandatory' && !hasAnyField) {
    throw new AppError(
      'Guarantor details are mandatory according to system configuration.',
      400
    );
  }

  if (!hasAnyField) {
    return null;
  }

  if (!fullName || fullName.length < 2) {
    throw new AppError(
      'Guarantor full name is required (at least 2 characters).',
      400
    );
  }

  const mobileNumber = normalizeIndianMobile(rawMobile);
  if (!mobileNumber) {
    throw new AppError(
      'Enter a valid 10-digit Indian mobile number for the guarantor.',
      400
    );
  }

  if (!relationship || relationship.length < 2) {
    throw new AppError('Guarantor relationship is required.', 400);
  }

  let monthlyIncome = null;
  if (
    g.monthlyIncome !== undefined &&
    g.monthlyIncome !== null &&
    String(g.monthlyIncome).trim() !== ''
  ) {
    const incomePaise = parseDecimalToScaledBigInt(
      g.monthlyIncome,
      2,
      'Guarantor Monthly Income'
    );
    monthlyIncome = Number(formatPaise(incomePaise));
  }

  let idDocumentTypeId = null;
  if (rawIdDocType) {
    idDocumentTypeId = parsePositiveId(
      rawIdDocType,
      'Guarantor ID Document Type'
    );
    const scope =
      companyId !== undefined
        ? buildCompanyWhereClause('company_id', companyId)
        : { clause: '1=1', params: [] };
    const [[docType]] = await conn.query(
      `SELECT id FROM master_document_types WHERE id = ? AND is_active = 1 AND ${scope.clause} LIMIT 1`,
      [idDocumentTypeId, ...scope.params]
    );
    if (!docType) {
      throw new AppError(
        'Selected Guarantor ID Document Type is invalid or inactive.',
        400
      );
    }
  }

  let idNumberEncrypted = null;
  let idNumberMasked = null;
  if (rawIdNum) {
    idNumberEncrypted = encryptDocumentNumber(rawIdNum);
    idNumberMasked = maskDocumentNumber(rawIdNum);
  }

  return {
    fullName,
    mobileNumber,
    relationship,
    address,
    occupation,
    monthlyIncome,
    idDocumentTypeId,
    idNumberEncrypted,
    idNumberMasked,
  };
}

function validateCollateralEntries(rawCollaterals) {
  if (!rawCollaterals || !Array.isArray(rawCollaterals)) return [];

  return rawCollaterals
    .filter((item) => {
      if (!item || typeof item !== 'object') return false;
      return Boolean(
        trimOptional(item.securityType) ||
          trimOptional(item.description) ||
          item.estimatedValue ||
          item.document
      );
    })
    .map((item, idx) => {
      const securityType = trimOptional(item.securityType, 100);
      const description = trimOptional(item.description, 500);
      if (!securityType || securityType.length < 2) {
        throw new AppError(
          `Collateral #${idx + 1}: Security Type is required.`,
          400
        );
      }

      const estimatedPaise = parseDecimalToScaledBigInt(
        item.estimatedValue === undefined ||
          item.estimatedValue === null ||
          String(item.estimatedValue).trim() === ''
          ? '0'
          : item.estimatedValue,
        2,
        `Collateral #${idx + 1} Estimated Value`
      );

      const verificationStatus = ALLOWED_COLLATERAL_STATUS.has(
        item.verificationStatus
      )
        ? item.verificationStatus
        : 'Pending';

      const parsedFile = item.document
        ? parseValidatedUpload(item.document, `Collateral #${idx + 1} Document`)
        : null;

      return {
        securityType,
        description,
        estimatedValueDecimal: formatPaise(estimatedPaise),
        verificationStatus,
        parsedFile,
      };
    });
}

function normalizeLateFeeInputs(payload, loanConfig) {
  const rawType = trimOptional(
    payload?.lateFeeType || loanConfig.lateFeeType || 'none',
    20
  ).toLowerCase();
  const lateFeeType = ALLOWED_LATE_FEE_TYPES.has(rawType) ? rawType : 'none';

  const rawVal =
    payload?.lateFeeValue !== undefined &&
    payload?.lateFeeValue !== null &&
    String(payload.lateFeeValue).trim() !== ''
      ? payload.lateFeeValue
      : loanConfig.lateFeeValue || '0';

  if (lateFeeType === 'none') {
    return { lateFeeType: 'none', lateFeeValueDecimal: '0.0000' };
  }

  const decimals = lateFeeType === 'flat' ? 2 : 4;
  const scaled = parseDecimalToScaledBigInt(rawVal, decimals, 'Late Fee');
  if (lateFeeType === 'percentage' && scaled > 100n * 10000n) {
    throw new AppError('Late fee percentage cannot exceed 100%.', 400);
  }
  return {
    lateFeeType,
    lateFeeValueDecimal: formatScaledBigInt(scaled, decimals),
  };
}

async function previewRepaymentSchedule(payload, auth = null) {
  const cid = auth ? normalizeCompanyId(auth.companyId) : undefined;
  const scope =
    cid !== undefined
      ? buildCompanyWhereClause('company_id', cid)
      : { clause: '1=1', params: [] };
  const conn = await pool.getConnection();
  try {
    const loanConfig = await systemSettingsModel.getLoanConfiguration(
      conn,
      cid ?? null
    );

    let interestType = payload?.interestType;
    if (!interestType && payload?.interestTypeId) {
      const [[row]] = await conn.query(
        `SELECT code, name FROM master_interest_types WHERE id = ? AND ${scope.clause} LIMIT 1`,
        [Number(payload.interestTypeId), ...scope.params]
      );
      interestType = row?.code || row?.name;
    }

    let repaymentFrequency = payload?.repaymentFrequencyCode;
    if (!repaymentFrequency && payload?.repaymentFrequencyId) {
      const [[row]] = await conn.query(
        `SELECT code, name, interval_days FROM master_repayment_frequencies WHERE id = ? AND ${scope.clause} LIMIT 1`,
        [Number(payload.repaymentFrequencyId), ...scope.params]
      );
      repaymentFrequency = row?.code || row?.name || row?.interval_days;
    }

    const calc = computeLoanSchedule({
      principalAmount: payload?.principalAmount,
      interestType,
      interestRate: payload?.interestRate,
      interestRatePeriod: payload?.interestRatePeriod || 'Yearly',
      repaymentFrequency,
      numberOfInstallments: payload?.numberOfInstallments,
      loanStartDate: payload?.loanStartDate || getTodayYmd(),
      firstRepaymentDate: payload?.firstRepaymentDate || payload?.loanStartDate || getTodayYmd(),
      processingFeeType:
        payload?.processingFeeType || loanConfig.processingFeeType,
      processingFeeRate:
        payload?.processingFeeRate !== undefined &&
        payload?.processingFeeRate !== null &&
        String(payload.processingFeeRate).trim() !== ''
          ? payload.processingFeeRate
          : loanConfig.processingFeeValue,
    });

    return {
      summary: {
        principalAmount: calc.principalAmount,
        interestType: calc.interestType,
        interestRate: calc.interestRate,
        interestRatePeriod: calc.interestRatePeriod,
        repaymentFrequencyCode: calc.repaymentFrequencyCode,
        numberOfInstallments: calc.numberOfInstallments,
        loanStartDate: calc.loanStartDate,
        firstRepaymentDate: calc.firstRepaymentDate,
        maturityDate: calc.maturityDate,
        totalInterest: calc.totalInterest,
        totalPayable: calc.totalPayable,
        installmentAmount: calc.installmentAmount,
        processingFeeType: calc.processingFeeType,
        processingFeeRate: Number(calc.processingFeeRateDecimal),
        processingFeeAmount: calc.processingFeeAmount,
      },
      installments: calc.installments.map((item) => ({
        installmentNumber: item.installmentNumber,
        dueDate: item.dueDate,
        openingPrincipal: Number(item.openingPrincipal),
        principalDue: Number(item.principalDue),
        interestDue: Number(item.interestDue),
        totalDue: Number(item.totalDue),
        closingPrincipal: Number(item.closingPrincipal),
      })),
    };
  } finally {
    conn.release();
  }
}

async function getLoanMeta(auth = null) {
  const cid = auth ? normalizeCompanyId(auth.companyId) : undefined;
  return loanModel.getLoanMetadata(pool, cid);
}

async function searchLoanCustomers({ query, auth }) {
  const search = trimOptional(query?.search, 100);
  const collectorUserId = auth?.role === 'Collector' ? auth.userId : null;
  const cid = normalizeCompanyId(auth?.companyId);
  const items = await loanModel.searchCustomersForLoan({
    search,
    limit: 25,
    collectorUserId,
    companyId: cid,
  });
  return { items };
}

async function getLoanList({ query, auth }) {
  const cid = normalizeCompanyId(auth?.companyId);
  const search = trimOptional(query?.search, 100);
  const loanTypeId = trimOptional(query?.loanTypeId || 'all', 30) || 'all';
  const status = trimOptional(query?.status || 'all', 40) || 'all';
  const assignedCollectorId =
    trimOptional(query?.assignedCollectorId || 'all', 30) || 'all';

  const parsedPage = Number(query?.page || 1);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const parsedLimit = Number(query?.limit || 15);
  const limit =
    Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 100
      ? parsedLimit
      : 15;

  let collectorUserId = null;
  let customerIdFilter = null;

  if (auth.role === 'Collector') {
    collectorUserId = auth.userId;
  }

  if (auth.role === 'Customer') {
    const ownCustomer = await customerModel.findCustomerByUserId(
      auth.userId,
      pool,
      { companyId: cid }
    );
    if (!ownCustomer) {
      return {
        items: [],
        pagination: { page: 1, limit, total: 0, totalPages: 1 },
        metadata: await loanModel.getLoanMetadata(pool, cid),
      };
    }
    customerIdFilter = ownCustomer.id;
  } else if (
    query?.customerId !== undefined &&
    query?.customerId !== null &&
    String(query.customerId).trim() !== ''
  ) {
    customerIdFilter = parsePositiveId(query.customerId, 'Customer ID');
  }

  const [listData, metadata] = await Promise.all([
    loanModel.listLoans({
      search,
      loanTypeId,
      status,
      assignedCollectorId,
      page,
      limit,
      collectorUserId,
      customerIdFilter,
      companyId: cid,
    }),
    loanModel.getLoanMetadata(pool, cid),
  ]);

  return {
    ...listData,
    metadata,
  };
}

async function buildLoanActorPermissions(auth) {
  if (!auth) {
    return { canManageCollector: false };
  }
  const cid = normalizeCompanyId(auth?.companyId);
  const canManageCollector =
    auth.role === 'Admin' ||
    (auth.role !== 'Customer' &&
      auth.role !== 'Collector' &&
      (await rolePermissionModel.hasRolePermission(
        auth.role,
        'loans.edit',
        undefined,
        cid
      )));
  return {
    canManageCollector: Boolean(canManageCollector),
  };
}

async function notifyCustomerLoanStatusInTx(
  { detail, nextStatus, messageSuffix = '' },
  conn
) {
  const customerUserId = detail?.loan?.customerUserId;
  const companyId = detail?.loan?.companyId;
  if (!customerUserId || !companyId) return;

  await notificationModel.insertCustomerEventNotificationInTx(
    {
      companyId,
      recipientUserId: customerUserId,
      notificationType: 'LOAN_STATUS_UPDATE',
      loanId: detail.loan.id,
      customerId: detail.loan.customerId,
      loanCode: detail.loan.loanCode,
      customerName: detail.loan.customerName,
      title: `Loan ${nextStatus} · ${detail.loan.loanCode}`,
      message: `Your loan ${detail.loan.loanCode} status has been updated to ${nextStatus}.${messageSuffix ? ` ${messageSuffix}` : ''}`,
      outstandingAmount: Number(detail.loan.outstandingAmount || 0),
      eventKey: `loan:${detail.loan.id}:${nextStatus}`,
    },
    conn
  );
}

async function getLoanDetails({ loanId, auth }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const detail = await loanModel.findLoanById(parsedId, {
    includeDecryptedGuarantor: auth?.role === 'Admin',
    companyId: cid,
  });
  if (!detail) {
    throw new AppError('Loan record not found.', 404);
  }
  assertLoanAccessScope(detail, auth);
  return {
    ...detail,
    actorPermissions: await buildLoanActorPermissions(auth),
  };
}

async function getLoanStatementPdf({ loanId, auth }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const detail = await loanModel.findLoanById(parsedId, {
    includeDecryptedGuarantor: false,
    companyId: cid,
  });
  if (!detail) {
    throw new AppError('Loan record not found.', 404);
  }
  assertLoanAccessScope(detail, auth);

  const effectiveCompanyId = detail.loan.companyId || cid;
  const [paymentData, company] = await Promise.all([
    collectionModel.listPaymentHistory({
      loanId: parsedId,
      companyId: effectiveCompanyId,
      page: 1,
      limit: 500,
    }),
    effectiveCompanyId ? companyModel.findCompanyById(effectiveCompanyId) : null,
  ]);

  const buffer = buildLoanStatementPdfBuffer({
    detail,
    payments: paymentData?.items || [],
    company: company || {},
  });
  const safeCode = String(detail.loan.loanCode || `LOAN-${parsedId}`).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  return {
    buffer,
    fileName: `Loan_Statement_${safeCode}.pdf`,
  };
}

async function createLoan({ payload, auth, ipAddress, userAgent }) {
  const customerId = parsePositiveId(payload?.customerId, 'Customer');
  const submitImmediately = Boolean(payload?.submitForApproval);
  const savedKeys = [];
  const cid = normalizeCompanyId(auth?.companyId);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const customer = await customerModel.findCustomerById(customerId, conn, {
      companyId: cid,
    });
    if (!customer) {
      throw new AppError('Selected customer does not exist.', 404);
    }
    const effectiveCompanyId = customer.companyId ?? cid;
    if (customer.accountStatus !== 'Active') {
      throw new AppError(
        'Loans cannot be created for an inactive or suspended customer account.',
        400
      );
    }
    if (customer.kycStatus !== 'Verified') {
      throw new AppError(
        'Loans can only be created for customers with Verified KYC status.',
        400
      );
    }

    if (auth.role === 'Collector') {
      const [[hasAssignedLoan]] = await conn.query(
        `SELECT 1 FROM loans WHERE customer_id = ? AND assigned_collector_id = ? LIMIT 1`,
        [customerId, auth.userId]
      );
      if (!hasAssignedLoan) {
        throw new AppError(
          'Access denied. You can only create loans for customers with loans assigned to you.',
          403
        );
      }
      if (
        payload?.assignedCollectorId !== undefined &&
        payload?.assignedCollectorId !== null &&
        payload?.assignedCollectorId !== '' &&
        Number(payload.assignedCollectorId) !== Number(auth.userId)
      ) {
        throw new AppError(
          'Access denied. Collectors cannot assign loans to other collectors.',
          403
        );
      }
    }

    const selectedCollector = await resolveCollectorUser(
      payload?.assignedCollectorId,
      conn,
      effectiveCompanyId
    );
    const assignedCollectorId = selectedCollector ? selectedCollector.id : null;

    const loanConfig = await systemSettingsModel.getLoanConfiguration(
      conn,
      effectiveCompanyId
    );
    const terms = await resolveLoanTermsMasterData(
      payload,
      conn,
      effectiveCompanyId
    );

    const loanTenure = Number(payload?.loanTenure);
    if (!Number.isInteger(loanTenure) || loanTenure < 1 || loanTenure > 3650) {
      throw new AppError(
        'Loan Tenure must be a positive whole number.',
        400
      );
    }

    const feeType =
      payload?.processingFeeType || loanConfig.processingFeeType;
    const feeRate =
      payload?.processingFeeRate !== undefined &&
      payload?.processingFeeRate !== null &&
      String(payload.processingFeeRate).trim() !== ''
        ? payload.processingFeeRate
        : loanConfig.processingFeeValue;

    const calc = computeLoanSchedule({
      principalAmount: payload?.principalAmount,
      interestType: terms.interestType,
      interestRate: payload?.interestRate,
      interestRatePeriod: payload?.interestRatePeriod || 'Yearly',
      repaymentFrequency: terms.repaymentFrequencyCode,
      numberOfInstallments: payload?.numberOfInstallments,
      loanStartDate: payload?.loanStartDate,
      firstRepaymentDate: payload?.firstRepaymentDate,
      processingFeeType: feeType,
      processingFeeRate: feeRate,
    });

    const lateFee = normalizeLateFeeInputs(payload, loanConfig);

    const guarantor = await validateGuarantorInput(
      payload?.guarantor,
      loanConfig.guarantorMode,
      conn,
      effectiveCompanyId
    );

    const collaterals = validateCollateralEntries(payload?.collaterals);
    const remarks = trimOptional(payload?.remarks, 500);
    const initialStatus = submitImmediately ? 'Pending Approval' : 'Draft';

    const { loanId, loanCode } = await loanModel.createLoanRecord(
      {
        customerId,
        companyId: effectiveCompanyId,
        loanTypeId: terms.loanTypeId,
        interestTypeId: terms.interestTypeId,
        repaymentFrequencyId: terms.repaymentFrequencyId,
        assignedCollectorId,
        preferredDisbursementMethodId: terms.preferredDisbursementMethodId,
        principalAmountDecimal: calc.principalAmountDecimal,
        interestType: calc.interestType,
        interestRateDecimal: calc.interestRateDecimal,
        interestRatePeriod: calc.interestRatePeriod,
        repaymentFrequencyCode: calc.repaymentFrequencyCode,
        loanTenure,
        numberOfInstallments: calc.numberOfInstallments,
        loanStartDate: calc.loanStartDate,
        firstRepaymentDate: calc.firstRepaymentDate,
        maturityDate: calc.maturityDate,
        processingFeeType: calc.processingFeeType,
        processingFeeRateDecimal: calc.processingFeeRateDecimal,
        processingFeeAmountDecimal: calc.processingFeeAmountDecimal,
        lateFeeType: lateFee.lateFeeType,
        lateFeeValueDecimal: lateFee.lateFeeValueDecimal,
        guarantorModeSnapshot: loanConfig.guarantorMode,
        totalInterestDecimal: calc.totalInterestDecimal,
        totalPayableDecimal: calc.totalPayableDecimal,
        installmentAmountDecimal: calc.installmentAmountDecimal,
        status: initialStatus,
        remarks,
        createdBy: auth.userId,
      },
      conn
    );

    await loanModel.replaceScheduleRows(loanId, calc.installments, conn);

    if (guarantor) {
      await loanModel.replaceGuarantorRow(loanId, guarantor, auth.userId, conn);
    }

    for (const col of collaterals) {
      let stored = null;
      if (col.parsedFile) {
        stored = await savePrivateFile(
          COLLATERAL_STORAGE_ROOT,
          loanId,
          col.parsedFile
        );
        savedKeys.push({ root: COLLATERAL_STORAGE_ROOT, key: stored.storageKey });
      }
      await loanModel.insertCollateralRow(
        loanId,
        customerId,
        {
          securityType: col.securityType,
          description: col.description,
          estimatedValueDecimal: col.estimatedValueDecimal,
          documentName: stored?.fileName || null,
          mimeType: stored?.mimeType || null,
          fileSize: stored?.fileSize || null,
          storageKey: stored?.storageKey || null,
          verificationStatus: col.verificationStatus,
        },
        auth.userId,
        conn
      );
    }

    await loanModel.insertAuditLog(
      {
        loanId,
        actorUserId: auth.userId,
        eventType: 'LOAN_CREATED',
        previousStatus: null,
        nextStatus: 'Draft',
        summary: `Loan application ${loanCode} created for ${customer.fullName} (Principal: ₹${calc.principalAmountDecimal}).`,
        details: {
          loanCode,
          principalAmount: calc.principalAmount,
          interestType: calc.interestType,
          interestRate: calc.interestRate,
          interestRatePeriod: calc.interestRatePeriod,
          numberOfInstallments: calc.numberOfInstallments,
          totalPayable: calc.totalPayable,
          assignedCollectorId,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    if (submitImmediately) {
      await loanModel.insertAuditLog(
        {
          loanId,
          actorUserId: auth.userId,
          eventType: 'SUBMITTED_FOR_APPROVAL',
          previousStatus: 'Draft',
          nextStatus: 'Pending Approval',
          summary: `Loan ${loanCode} submitted for approval.`,
          ipAddress,
          userAgent,
        },
        conn
      );
    }

    await conn.commit();
    return loanModel.findLoanById(loanId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    for (const entry of savedKeys) {
      await deletePrivateFileQuietly(entry.root, entry.key);
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function updateLoanDraft({ loanId, payload, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const savedKeys = [];
  const cid = normalizeCompanyId(auth?.companyId);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (detail.loan.termsLockedAt || detail.loan.status !== 'Draft') {
      throw new AppError(
        'Original loan terms can only be edited while in Draft status. Approved terms are locked.',
        400
      );
    }

    const hasCollectorField = Object.prototype.hasOwnProperty.call(
      payload || {},
      'assignedCollectorId'
    );
    const termFieldKeys = [
      'loanTypeId',
      'interestType',
      'interestTypeId',
      'repaymentFrequencyId',
      'principalAmount',
      'interestRate',
      'interestRatePeriod',
      'loanTenure',
      'numberOfInstallments',
      'loanStartDate',
      'firstRepaymentDate',
      'processingFeeType',
      'processingFeeRate',
      'lateFeeType',
      'lateFeeValue',
      'preferredDisbursementMethodId',
      'guarantor',
      'collaterals',
    ];
    const hasTermFields = termFieldKeys.some(
      (k) => payload && Object.prototype.hasOwnProperty.call(payload, k)
    );

    if (hasCollectorField && !hasTermFields) {
      const nextCollector = await resolveCollectorUser(
        payload.assignedCollectorId,
        conn,
        detail.loan.companyId ?? cid
      );
      const nextCollectorId = nextCollector ? nextCollector.id : null;
      const prevCollectorId = detail.loan.assignedCollectorId || null;

      await conn.query(
        `UPDATE loans
         SET assigned_collector_id = ?,
             updated_by = ?
         WHERE id = ?`,
        [nextCollectorId, auth.userId, parsedId]
      );

      if (Number(prevCollectorId || 0) !== Number(nextCollectorId || 0)) {
        if (nextCollectorId) {
          await collectorFieldOpsModel.syncActivePromisesCollectorInTx(
            {
              companyId: detail.loan.companyId ?? cid,
              loanIds: [parsedId],
              collectorId: nextCollectorId,
            },
            conn
          );
        }

        await loanModel.insertAuditLog(
          {
            loanId: parsedId,
            actorUserId: auth.userId,
            eventType: 'LOAN_COLLECTOR_UPDATED',
            previousStatus: detail.loan.status,
            nextStatus: detail.loan.status,
            summary: nextCollector
              ? `Collector for ${detail.loan.loanCode} updated to ${nextCollector.fullName}.`
              : `Collector assignment removed for ${detail.loan.loanCode} (Unassigned).`,
            details: {
              previousCollectorId: prevCollectorId,
              previousCollectorName: detail.loan.assignedCollectorName || null,
              newCollectorId: nextCollectorId,
              newCollectorName: nextCollector ? nextCollector.fullName : null,
            },
            ipAddress,
            userAgent,
          },
          conn
        );
      }

      await conn.commit();
      return {
        ...(await loanModel.findLoanById(parsedId, {
          includeDecryptedGuarantor: auth?.role === 'Admin',
        })),
        actorPermissions: await buildLoanActorPermissions(auth),
      };
    }

    const effectiveCompanyId = detail.loan.companyId ?? cid;
    const loanConfig = await systemSettingsModel.getLoanConfiguration(
      conn,
      effectiveCompanyId
    );
    const terms = await resolveLoanTermsMasterData(
      payload,
      conn,
      effectiveCompanyId
    );

    const loanTenure = Number(payload?.loanTenure);
    if (!Number.isInteger(loanTenure) || loanTenure < 1 || loanTenure > 3650) {
      throw new AppError('Loan Tenure must be a positive whole number.', 400);
    }

    const calc = computeLoanSchedule({
      principalAmount: payload?.principalAmount,
      interestType: terms.interestType,
      interestRate: payload?.interestRate,
      interestRatePeriod: payload?.interestRatePeriod || 'Yearly',
      repaymentFrequency: terms.repaymentFrequencyCode,
      numberOfInstallments: payload?.numberOfInstallments,
      loanStartDate: payload?.loanStartDate,
      firstRepaymentDate: payload?.firstRepaymentDate,
      processingFeeType:
        payload?.processingFeeType || detail.loan.processingFeeType,
      processingFeeRate:
        payload?.processingFeeRate !== undefined &&
        payload?.processingFeeRate !== null &&
        String(payload.processingFeeRate).trim() !== ''
          ? payload.processingFeeRate
          : detail.loan.processingFeeRate,
    });

    const lateFee = normalizeLateFeeInputs(payload, loanConfig);
    const guarantor = await validateGuarantorInput(
      payload?.guarantor,
      detail.loan.guarantorModeSnapshot || loanConfig.guarantorMode,
      conn,
      effectiveCompanyId
    );
    const collaterals = validateCollateralEntries(payload?.collaterals);
    const nextCollector = hasCollectorField
      ? await resolveCollectorUser(
          payload.assignedCollectorId,
          conn,
          effectiveCompanyId
        )
      : null;
    const nextAssignedCollectorId = hasCollectorField
      ? nextCollector
        ? nextCollector.id
        : null
      : detail.loan.assignedCollectorId || null;
    const prevAssignedCollectorId = detail.loan.assignedCollectorId || null;

    await conn.query(
      `UPDATE loans
       SET loan_type_id = ?,
           interest_type_id = ?,
           repayment_frequency_id = ?,
           assigned_collector_id = ?,
           preferred_disbursement_method_id = ?,
           principal_amount = ?,
           interest_calculation_type = ?,
           interest_rate = ?,
           interest_rate_period = ?,
           repayment_frequency_code = ?,
           loan_tenure = ?,
           number_of_installments = ?,
           loan_start_date = ?,
           first_repayment_date = ?,
           maturity_date = ?,
           processing_fee_type = ?,
           processing_fee_rate = ?,
           processing_fee_amount = ?,
           late_fee_type = ?,
           late_fee_value = ?,
           total_interest = ?,
           total_payable = ?,
           installment_amount = ?,
           outstanding_amount = ?,
           remarks = ?,
           updated_by = ?
       WHERE id = ?`,
      [
        terms.loanTypeId,
        terms.interestTypeId,
        terms.repaymentFrequencyId,
        nextAssignedCollectorId,
        terms.preferredDisbursementMethodId,
        calc.principalAmountDecimal,
        calc.interestType,
        calc.interestRateDecimal,
        calc.interestRatePeriod,
        calc.repaymentFrequencyCode,
        loanTenure,
        calc.numberOfInstallments,
        calc.loanStartDate,
        calc.firstRepaymentDate,
        calc.maturityDate,
        calc.processingFeeType,
        calc.processingFeeRateDecimal,
        calc.processingFeeAmountDecimal,
        lateFee.lateFeeType,
        lateFee.lateFeeValueDecimal,
        calc.totalInterestDecimal,
        calc.totalPayableDecimal,
        calc.installmentAmountDecimal,
        calc.totalPayableDecimal,
        trimOptional(payload?.remarks, 500) || null,
        auth.userId,
        parsedId,
      ]
    );

    await loanModel.replaceScheduleRows(parsedId, calc.installments, conn);
    if (payload?.guarantor !== undefined) {
      await loanModel.replaceGuarantorRow(parsedId, guarantor, auth.userId, conn);
    }

    for (const col of collaterals) {
      let stored = null;
      if (col.parsedFile) {
        stored = await savePrivateFile(
          COLLATERAL_STORAGE_ROOT,
          parsedId,
          col.parsedFile
        );
        savedKeys.push({ root: COLLATERAL_STORAGE_ROOT, key: stored.storageKey });
      }
      await loanModel.insertCollateralRow(
        parsedId,
        detail.loan.customerId,
        {
          securityType: col.securityType,
          description: col.description,
          estimatedValueDecimal: col.estimatedValueDecimal,
          documentName: stored?.fileName || null,
          mimeType: stored?.mimeType || null,
          fileSize: stored?.fileSize || null,
          storageKey: stored?.storageKey || null,
          verificationStatus: col.verificationStatus,
        },
        auth.userId,
        conn
      );
    }

    if (Number(prevAssignedCollectorId || 0) !== Number(nextAssignedCollectorId || 0)) {
      if (nextAssignedCollectorId) {
        await collectorFieldOpsModel.syncActivePromisesCollectorInTx(
          {
            companyId: detail.loan.companyId ?? cid,
            loanIds: [parsedId],
            collectorId: nextAssignedCollectorId,
          },
          conn
        );
      }

      await notificationModel.syncLoanScopeNotificationsInTx(
        {
          companyId: detail.loan.companyId ?? cid,
          loanId: parsedId,
          activeCollectorId: nextAssignedCollectorId,
        },
        conn
      );

      await loanModel.insertAuditLog(
        {
          loanId: parsedId,
          actorUserId: auth.userId,
          eventType: 'LOAN_COLLECTOR_UPDATED',
          previousStatus: detail.loan.status,
          nextStatus: detail.loan.status,
          summary: nextCollector
            ? `Collector for ${detail.loan.loanCode} updated to ${nextCollector.fullName}.`
            : `Collector assignment removed for ${detail.loan.loanCode} (Unassigned).`,
          details: {
            previousCollectorId: prevAssignedCollectorId,
            previousCollectorName: detail.loan.assignedCollectorName || null,
            newCollectorId: nextAssignedCollectorId,
            newCollectorName: nextCollector ? nextCollector.fullName : null,
          },
          ipAddress,
          userAgent,
        },
        conn
      );
    }

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'LOAN_UPDATED',
        previousStatus: detail.loan.status,
        nextStatus: detail.loan.status,
        summary: `Draft loan ${detail.loan.loanCode} terms updated.`,
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    for (const entry of savedKeys) {
      await deletePrivateFileQuietly(entry.root, entry.key);
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function submitLoan({ loanId, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (detail.loan.status !== 'Draft') {
      throw new AppError(
        `Only Draft loans can be submitted for approval (current status: ${detail.loan.status}).`,
        400
      );
    }

    if (detail.loan.customerKycStatus !== 'Verified') {
      throw new AppError(
        'Cannot submit loan: Customer KYC status is not Verified.',
        400
      );
    }

    if (
      detail.loan.guarantorModeSnapshot === 'mandatory' &&
      detail.guarantors.length === 0
    ) {
      throw new AppError(
        'Cannot submit loan: Guarantor details are mandatory.',
        400
      );
    }

    await conn.query(
      `UPDATE loans
       SET status = 'Pending Approval',
           submitted_by = ?,
           submitted_at = NOW(),
           updated_by = ?
       WHERE id = ?`,
      [auth.userId, auth.userId, parsedId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'SUBMITTED_FOR_APPROVAL',
        previousStatus: 'Draft',
        nextStatus: 'Pending Approval',
        summary: `Loan ${detail.loan.loanCode} submitted for approval.`,
        ipAddress,
        userAgent,
      },
      conn
    );

    await notificationModel.syncLoanScopeNotificationsInTx(
      {
        companyId: detail.loan.companyId ?? cid,
        loanId: parsedId,
        resolveAll: true,
      },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function approveLoan({ loanId, payload, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (detail.loan.status !== 'Pending Approval') {
      throw new AppError(
        `Loan must be in Pending Approval status before approval (current: ${detail.loan.status}).`,
        400
      );
    }

    if (
      auth?.role !== 'Admin' &&
      Number(detail.loan.createdById) === Number(auth.userId)
    ) {
      throw new AppError(
        'Loan creator cannot approve their own loan. Another authorized Admin or Manager must review and approve it.',
        403
      );
    }

    if (detail.loan.customerKycStatus !== 'Verified') {
      throw new AppError(
        'Cannot approve loan because customer KYC status is no longer Verified.',
        400
      );
    }

    const approvalRemarks = trimOptional(payload?.remarks, 500);

    await conn.query(
      `UPDATE loans
       SET status = 'Approved',
           approved_by = ?,
           approved_at = NOW(),
           terms_locked_at = COALESCE(terms_locked_at, NOW()),
           updated_by = ?
       WHERE id = ?`,
      [auth.userId, auth.userId, parsedId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'LOAN_APPROVED',
        previousStatus: 'Pending Approval',
        nextStatus: 'Approved',
        summary: `Loan ${detail.loan.loanCode} approved. Original approved terms locked.`,
        details: approvalRemarks ? { remarks: approvalRemarks } : null,
        ipAddress,
        userAgent,
      },
      conn
    );

    await notifyCustomerLoanStatusInTx({ detail, nextStatus: 'Approved' }, conn);

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function rejectLoan({ loanId, payload, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const rejectionReason = trimOptional(
    payload?.rejectionReason || payload?.reason,
    500
  );
  if (!rejectionReason || rejectionReason.length < 5) {
    throw new AppError(
      'Rejection reason is required (at least 5 characters).',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (detail.loan.status !== 'Pending Approval') {
      throw new AppError(
        `Only Pending Approval loans can be rejected (current: ${detail.loan.status}).`,
        400
      );
    }

    await conn.query(
      `UPDATE loans
       SET status = 'Rejected',
           outstanding_amount = 0.00,
           rejection_reason = ?,
           rejected_by = ?,
           rejected_at = NOW(),
           updated_by = ?
       WHERE id = ?`,
      [rejectionReason, auth.userId, auth.userId, parsedId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'LOAN_REJECTED',
        previousStatus: 'Pending Approval',
        nextStatus: 'Rejected',
        summary: `Loan ${detail.loan.loanCode} rejected: ${rejectionReason}`,
        details: { rejectionReason },
        ipAddress,
        userAgent,
      },
      conn
    );

    await notifyCustomerLoanStatusInTx(
      { detail, nextStatus: 'Rejected', messageSuffix: `Reason: ${rejectionReason}` },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function cancelLoan({ loanId, payload, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const cancellationReason = trimOptional(
    payload?.cancellationReason || payload?.reason,
    500
  );
  if (!cancellationReason || cancellationReason.length < 5) {
    throw new AppError(
      'Cancellation reason is required (at least 5 characters).',
      400
    );
  }

  const cancellableStatuses = new Set([
    'Draft',
    'Pending Approval',
    'Approved',
    'Disbursement Pending',
  ]);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (!cancellableStatuses.has(detail.loan.status)) {
      throw new AppError(
        `Loans in "${detail.loan.status}" status cannot be cancelled.`,
        400
      );
    }

    const prevStatus = detail.loan.status;
    await conn.query(
      `UPDATE loans
       SET status = 'Cancelled',
           outstanding_amount = 0.00,
           cancellation_reason = ?,
           cancelled_by = ?,
           cancelled_at = NOW(),
           updated_by = ?
       WHERE id = ?`,
      [cancellationReason, auth.userId, auth.userId, parsedId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'LOAN_CANCELLED',
        previousStatus: prevStatus,
        nextStatus: 'Cancelled',
        summary: `Loan ${detail.loan.loanCode} cancelled: ${cancellationReason}`,
        details: { cancellationReason },
        ipAddress,
        userAgent,
      },
      conn
    );

    await notifyCustomerLoanStatusInTx(
      { detail, nextStatus: 'Cancelled', messageSuffix: `Reason: ${cancellationReason}` },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function moveToDisbursementPending({ loanId, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (detail.loan.status !== 'Approved') {
      throw new AppError(
        `Only Approved loans can move to Disbursement Pending (current: ${detail.loan.status}).`,
        400
      );
    }

    await conn.query(
      `UPDATE loans
       SET status = 'Disbursement Pending',
           updated_by = ?
       WHERE id = ?`,
      [auth.userId, parsedId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'DISBURSEMENT_PENDING',
        previousStatus: 'Approved',
        nextStatus: 'Disbursement Pending',
        summary: `Loan ${detail.loan.loanCode} queued for disbursement.`,
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function disburseLoan({ loanId, payload, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const paymentMethodId = parsePositiveId(
    payload?.paymentMethodId,
    'Disbursement Method'
  );
  const { ymd: disbursementDate } = parseYmdDate(
    payload?.disbursementDate,
    'Disbursement Date'
  );
  const remarks = trimOptional(payload?.remarks, 500);
  const parsedProof = payload?.proofFile
    ? parseValidatedUpload(payload.proofFile, 'Disbursement Supporting Proof')
    : null;

  let storedProof = null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);
    const effectiveCompanyId = detail.loan.companyId ?? cid;
    const companyScope = buildCompanyWhereClause('company_id', effectiveCompanyId);

    if (detail.loan.status !== 'Disbursement Pending') {
      throw new AppError(
        `Loan must be in Disbursement Pending status before disbursement (current: ${detail.loan.status}).`,
        400
      );
    }

    if (disbursementDate < detail.loan.loanStartDate) {
      throw new AppError(
        'Disbursement Date cannot be earlier than Loan Start Date.',
        400
      );
    }

    const [[pmRow]] = await conn.query(
      `SELECT id, name, code FROM master_payment_methods WHERE id = ? AND is_active = 1 AND ${companyScope.clause} LIMIT 1`,
      [paymentMethodId, ...companyScope.params]
    );
    if (!pmRow) {
      throw new AppError(
        'Selected Disbursement Method is invalid or inactive.',
        400
      );
    }

    const rawTxRef = trimOptional(payload?.transactionReference, 120);
    const isCash = String(pmRow.code || '').toUpperCase() === 'CASH';
    if (!isCash && (!rawTxRef || rawTxRef.length < 3)) {
      throw new AppError(
        `Transaction reference is required for ${pmRow.name} disbursement.`,
        400
      );
    }

    const txRef = rawTxRef || null;
    if (txRef) {
      const [[dupRef]] = await conn.query(
        `SELECT id FROM loan_disbursements WHERE ${companyScope.clause} AND transaction_reference = ? LIMIT 1`,
        [...companyScope.params, txRef]
      );
      if (dupRef) {
        throw new AppError(
          `Transaction reference "${txRef}" has already been used for another disbursement.`,
          409
        );
      }
    }

    const principalPaise = parseDecimalToScaledBigInt(
      detail.loan.principalAmount,
      2,
      'Principal'
    );
    const feePaise = parseDecimalToScaledBigInt(
      detail.loan.processingFeeAmount,
      2,
      'Processing Fee'
    );
    const netDisbursedPaise = principalPaise - feePaise;

    if (parsedProof) {
      storedProof = await savePrivateFile(
        DISBURSEMENT_STORAGE_ROOT,
        parsedId,
        parsedProof
      );
    }

    const [disbRes] = await conn.query(
      `INSERT INTO loan_disbursements (
        loan_id, company_id, payment_method_id, disbursed_amount, processing_fee_deducted,
        net_disbursed_amount, transaction_reference, disbursement_date,
        proof_file_name, proof_mime_type, proof_file_size, proof_storage_key,
        remarks, disbursed_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        parsedId,
        effectiveCompanyId,
        pmRow.id,
        formatPaise(principalPaise),
        formatPaise(feePaise),
        formatPaise(netDisbursedPaise),
        txRef,
        disbursementDate,
        storedProof?.fileName || null,
        storedProof?.mimeType || null,
        storedProof?.fileSize || null,
        storedProof?.storageKey || null,
        remarks || null,
        auth.userId,
      ]
    );

    const ledgerAccount = await accountModel.resolveFinancialAccount(
      { paymentMethodId: pmRow.id, companyId: effectiveCompanyId },
      conn
    );
    if (ledgerAccount) {
      await accountModel.insertLedgerEntry(
        {
          companyId: effectiveCompanyId,
          transactionDate: disbursementDate,
          transactionType: 'Loan Disbursement',
          category: 'Loan Disbursement',
          description: `Disbursement for ${detail.loan.loanCode}`,
          amountDecimal: formatPaise(principalPaise),
          paymentMethodId: pmRow.id,
          paymentMethodName: pmRow.name,
          accountId: ledgerAccount.id,
          sourceType: 'loan_disbursement',
          sourceId: disbRes.insertId,
          recordedBy: auth.userId,
          ipAddress,
          userAgent,
        },
        conn
      );

      if (feePaise > 0n) {
        await accountModel.insertLedgerEntry(
          {
            companyId: effectiveCompanyId,
            transactionDate: disbursementDate,
            transactionType: 'Income',
            category: 'Processing Fees',
            description: `Processing fee on ${detail.loan.loanCode}`,
            amountDecimal: formatPaise(feePaise),
            paymentMethodId: pmRow.id,
            paymentMethodName: pmRow.name,
            accountId: ledgerAccount.id,
            sourceType: 'loan_processing_fee',
            sourceId: disbRes.insertId,
            recordedBy: auth.userId,
            ipAddress,
            userAgent,
          },
          conn
        );
      }
    }

    const totalPayablePaise = parseDecimalToScaledBigInt(
      detail.loan.totalPayable,
      2,
      'Total Payable'
    );

    await conn.query(
      `UPDATE loans
       SET status = 'Disbursed',
           disbursed_at = NOW(),
           outstanding_amount = ?,
           updated_by = ?
       WHERE id = ?`,
      [formatPaise(totalPayablePaise), auth.userId, parsedId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'LOAN_DISBURSED',
        previousStatus: 'Disbursement Pending',
        nextStatus: 'Disbursed',
        summary: `Loan ${detail.loan.loanCode} disbursed via ${pmRow.name} (Net: ₹${formatPaise(netDisbursedPaise)}).`,
        details: {
          paymentMethod: pmRow.name,
          transactionReference: txRef,
          disbursementDate,
          netDisbursedAmount: Number(formatPaise(netDisbursedPaise)),
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await notifyCustomerLoanStatusInTx(
      {
        detail,
        nextStatus: 'Disbursed',
        messageSuffix: `Disbursed via ${pmRow.name} on ${disbursementDate}.`,
      },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    if (storedProof?.storageKey) {
      await deletePrivateFileQuietly(
        DISBURSEMENT_STORAGE_ROOT,
        storedProof.storageKey
      );
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function activateLoan({ loanId, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (detail.loan.status !== 'Disbursed') {
      throw new AppError(
        `Only Disbursed loans can be activated (current: ${detail.loan.status}).`,
        400
      );
    }

    const today = getTodayYmd();
    await conn.query(
      `UPDATE loan_repayment_schedules
       SET status = CASE
         WHEN due_date < ? THEN 'Overdue'
         WHEN due_date = ? THEN 'Due Today'
         ELSE 'Upcoming'
       END
       WHERE loan_id = ? AND status IN ('Upcoming', 'Due Today', 'Overdue')`,
      [today, today, parsedId]
    );

    const [[overdueAgg]] = await conn.query(
      `SELECT COALESCE(SUM(remaining_amount), 0) AS overdueSum
       FROM loan_repayment_schedules
       WHERE loan_id = ? AND status = 'Overdue'`,
      [parsedId]
    );

    await conn.query(
      `UPDATE loans
       SET status = 'Active',
           activated_at = NOW(),
           overdue_amount = ?,
           updated_by = ?
       WHERE id = ?`,
      [Number(overdueAgg?.overdueSum || 0).toFixed(2), auth.userId, parsedId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'LOAN_ACTIVATED',
        previousStatus: 'Disbursed',
        nextStatus: 'Active',
        summary: `Loan ${detail.loan.loanCode} activated and repayment schedule opened.`,
        ipAddress,
        userAgent,
      },
      conn
    );

    await notifyCustomerLoanStatusInTx(
      {
        detail,
        nextStatus: 'Active',
        messageSuffix: 'Your EMI repayment schedule is now active.',
      },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function addCollateral({ loanId, payload, auth, ipAddress, userAgent }) {
  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const [entry] = validateCollateralEntries([payload]);
  if (!entry) {
    throw new AppError('Valid collateral details are required.', 400);
  }

  let stored = null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (entry.parsedFile) {
      stored = await savePrivateFile(
        COLLATERAL_STORAGE_ROOT,
        parsedId,
        entry.parsedFile
      );
    }

    await loanModel.insertCollateralRow(
      parsedId,
      detail.loan.customerId,
      {
        securityType: entry.securityType,
        description: entry.description,
        estimatedValueDecimal: entry.estimatedValueDecimal,
        documentName: stored?.fileName || null,
        mimeType: stored?.mimeType || null,
        fileSize: stored?.fileSize || null,
        storageKey: stored?.storageKey || null,
        verificationStatus: 'Pending',
      },
      auth.userId,
      conn
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'COLLATERAL_ADDED',
        previousStatus: detail.loan.status,
        nextStatus: detail.loan.status,
        summary: `Added collateral (${entry.securityType}) to loan ${detail.loan.loanCode}.`,
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    if (stored?.storageKey) {
      await deletePrivateFileQuietly(COLLATERAL_STORAGE_ROOT, stored.storageKey);
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function verifyCollateral({
  loanId,
  collateralId,
  verificationStatus,
  auth,
  ipAddress,
  userAgent,
}) {
  const parsedLoanId = parsePositiveId(loanId, 'Loan ID');
  const parsedColId = parsePositiveId(collateralId, 'Collateral ID');
  const cid = normalizeCompanyId(auth?.companyId);
  if (!['Verified', 'Rejected'].includes(verificationStatus)) {
    throw new AppError(
      'Collateral verification status must be Verified or Rejected.',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedLoanId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    const existing = await loanModel.findCollateralById(
      parsedLoanId,
      parsedColId,
      conn
    );
    if (!existing) {
      throw new AppError('Collateral record not found.', 404);
    }

    await conn.query(
      `UPDATE loan_collaterals
       SET verification_status = ?, verified_by = ?, verified_at = NOW()
       WHERE id = ?`,
      [verificationStatus, auth.userId, parsedColId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedLoanId,
        actorUserId: auth.userId,
        eventType: 'COLLATERAL_VERIFIED',
        previousStatus: detail.loan.status,
        nextStatus: detail.loan.status,
        summary: `Collateral "${existing.security_type}" marked as ${verificationStatus}.`,
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedLoanId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function getCollateralFileBinary({ loanId, collateralId, auth }) {
  const detail = await getLoanDetails({ loanId, auth });
  const parsedColId = parsePositiveId(collateralId, 'Collateral ID');
  const col = await loanModel.findCollateralById(detail.loan.id, parsedColId);
  if (!col || !col.storage_key) {
    throw new AppError('Collateral document not found.', 404);
  }
  const buffer = await readPrivateFile(COLLATERAL_STORAGE_ROOT, col.storage_key);
  return {
    fileName: col.document_name || 'collateral-document',
    mimeType: col.mime_type || 'application/octet-stream',
    buffer,
  };
}

async function getDisbursementProofBinary({ loanId, auth }) {
  const detail = await getLoanDetails({ loanId, auth });
  const disb = await loanModel.findDisbursementByLoanId(detail.loan.id);
  if (!disb || !disb.proof_storage_key) {
    throw new AppError('Disbursement proof document not found.', 404);
  }
  const buffer = await readPrivateFile(
    DISBURSEMENT_STORAGE_ROOT,
    disb.proof_storage_key
  );
  return {
    fileName: disb.proof_file_name || 'disbursement-proof',
    mimeType: disb.proof_mime_type || 'application/octet-stream',
    buffer,
  };
}

async function applyAuthorizedCorrection({
  loanId,
  payload,
  auth,
  ipAddress,
  userAgent,
}) {
  if (auth.role !== 'Admin') {
    throw new AppError(
      'Only an Admin can record an authorized post-approval loan correction.',
      403
    );
  }

  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const correctionReason = trimOptional(payload?.correctionReason, 500);
  if (!correctionReason || correctionReason.length < 5) {
    throw new AppError(
      'Authorized correction reason is required (at least 5 characters).',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    const updates = [];
    const params = [];
    const changes = {};

    if (payload?.assignedCollectorId !== undefined) {
      const nextCollector = await resolveCollectorUser(
        payload.assignedCollectorId,
        conn,
        detail.loan.companyId ?? cid
      );
      const collectorId = nextCollector ? nextCollector.id : null;
      updates.push('assigned_collector_id = ?');
      params.push(collectorId);
      changes.assignedCollectorId = {
        from: detail.loan.assignedCollectorId,
        to: collectorId,
      };
      if (
        collectorId &&
        Number(collectorId) !== Number(detail.loan.assignedCollectorId || 0)
      ) {
        await collectorFieldOpsModel.syncActivePromisesCollectorInTx(
          {
            companyId: detail.loan.companyId ?? cid,
            loanIds: [parsedId],
            collectorId,
          },
          conn
        );
      }
    }

    if (payload?.remarks !== undefined) {
      const nextRemarks = trimOptional(payload.remarks, 500) || null;
      updates.push('remarks = ?');
      params.push(nextRemarks);
      changes.remarks = { from: detail.loan.remarks, to: nextRemarks };
    }

    if (updates.length === 0) {
      throw new AppError(
        'Provide at least one permitted correction field (collector or remarks). Original principal, rate, and schedule remain locked.',
        400
      );
    }

    updates.push('updated_by = ?');
    params.push(auth.userId, parsedId);

    await conn.query(
      `UPDATE loans SET ${updates.join(', ')} WHERE id = ?`,
      params
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'AUTHORIZED_CORRECTION',
        previousStatus: detail.loan.status,
        nextStatus: detail.loan.status,
        summary: `Authorized correction applied to ${detail.loan.loanCode}: ${correctionReason}`,
        details: { correctionReason, changes },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return loanModel.findLoanById(parsedId, { includeDecryptedGuarantor: true });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function assignLoanCollector({
  loanId,
  assignedCollectorId,
  remarks = '',
  auth,
  ipAddress,
  userAgent,
}) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }
  if (auth.role === 'Customer' || auth.role === 'Collector') {
    throw new AppError(
      'Access denied. You do not have permission to manage loan collector assignments.',
      403
    );
  }
  if (assignedCollectorId === undefined) {
    throw new AppError(
      'assignedCollectorId is required (pass a valid Collector ID or null to unassign).',
      400
    );
  }

  const parsedId = parsePositiveId(loanId, 'Loan ID');
  const cleanRemarks = trimOptional(remarks, 255);
  const cid = normalizeCompanyId(auth?.companyId);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const detail = await loanModel.findLoanById(
      parsedId,
      { forUpdate: true, includeDecryptedGuarantor: auth?.role === 'Admin', companyId: cid },
      conn
    );
    if (!detail) {
      throw new AppError('Loan record not found.', 404);
    }
    assertLoanAccessScope(detail, auth);

    if (!COLLECTOR_EDIT_ALLOWED_STATUSES.has(detail.loan.status)) {
      throw new AppError(
        `Collector assignment cannot be modified for ${detail.loan.status} loans.`,
        400
      );
    }

    const nextCollector = await resolveCollectorUser(
      assignedCollectorId,
      conn,
      detail.loan.companyId ?? cid
    );
    const nextCollectorId = nextCollector ? nextCollector.id : null;
    const prevCollectorId = detail.loan.assignedCollectorId || null;

    await conn.query(
      `UPDATE loans
       SET assigned_collector_id = ?,
           updated_by = ?
       WHERE id = ?`,
      [nextCollectorId, auth.userId, parsedId]
    );

    const summary = nextCollector
      ? `Collector for ${detail.loan.loanCode} updated to ${nextCollector.fullName}${cleanRemarks ? ` — ${cleanRemarks}` : ''}`
      : `Collector assignment removed for ${detail.loan.loanCode} (Unassigned)${cleanRemarks ? ` — ${cleanRemarks}` : ''}`;

    await loanModel.insertAuditLog(
      {
        loanId: parsedId,
        actorUserId: auth.userId,
        eventType: 'LOAN_COLLECTOR_UPDATED',
        previousStatus: detail.loan.status,
        nextStatus: detail.loan.status,
        summary,
        details: {
          previousCollectorId: prevCollectorId,
          previousCollectorName: detail.loan.assignedCollectorName || null,
          newCollectorId: nextCollectorId,
          newCollectorName: nextCollector ? nextCollector.fullName : null,
          remarks: cleanRemarks || null,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    if (nextCollectorId && Number(prevCollectorId || 0) !== Number(nextCollectorId)) {
      await collectorFieldOpsModel.syncActivePromisesCollectorInTx(
        {
          companyId: detail.loan.companyId ?? cid,
          loanIds: [parsedId],
          collectorId: nextCollectorId,
        },
        conn
      );
    }

    await notificationModel.syncLoanScopeNotificationsInTx(
      {
        companyId: detail.loan.companyId ?? cid,
        loanId: parsedId,
        activeCollectorId: nextCollectorId,
      },
      conn
    );

    await conn.commit();

    const updated = await loanModel.findLoanById(parsedId, {
      includeDecryptedGuarantor: auth?.role === 'Admin',
    });
    return {
      ...updated,
      actorPermissions: await buildLoanActorPermissions(auth),
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  resolveCollectorUser,
  buildLoanActorPermissions,
  getLoanMeta,
  searchLoanCustomers,
  previewRepaymentSchedule,
  getLoanList,
  getLoanDetails,
  getLoanStatementPdf,
  createLoan,
  updateLoanDraft,
  assignLoanCollector,
  submitLoan,
  approveLoan,
  rejectLoan,
  cancelLoan,
  moveToDisbursementPending,
  disburseLoan,
  activateLoan,
  addCollateral,
  verifyCollateral,
  getCollateralFileBinary,
  getDisbursementProofBinary,
  applyAuthorizedCorrection,
};
