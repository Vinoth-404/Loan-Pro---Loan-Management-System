const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const { seedCompanyDefaults } = require('../config/schema');
const companyModel = require('../models/companyModel');
const systemSettingsModel = require('../models/systemSettingsModel');
const userModel = require('../models/userModel');
const {
  AppError,
  normalizeIndianMobile,
  validateLogoDataUrl,
  validateStrongPassword,
  validateUsername,
} = require('../utils/validation');

const BCRYPT_SALT_ROUNDS = 12;

async function getSetupStatus() {
  const [initState, hasAdmin, company] = await Promise.all([
    systemSettingsModel.getInitializationState(),
    userModel.findAdminExists(),
    companyModel.findPrimaryCompany(),
  ]);

  const isInitialized = Boolean(initState.isInitialized);

  return {
    isInitialized,
    setupLocked: isInitialized,
    initializedAt: initState.initializedAt,
    hasAdmin,
    hasCompany: Boolean(company),
    company: company
      ? {
          id: company.id,
          name: company.company_name,
          branchName: company.branch_name || '',
        }
      : null,
  };
}

async function initializeSystem(payload) {
  const companyInput = payload?.company || {};
  const adminInput = payload?.admin || {};

  const companyName = String(companyInput.name || '').trim();
  const branchName = String(companyInput.branchName || '').trim();
  const companyMobile = normalizeIndianMobile(companyInput.mobile);
  const companyAddress = String(companyInput.address || '').trim();
  const logoCheck = validateLogoDataUrl(companyInput.logoDataUrl);

  if (companyName.length < 2) {
    throw new AppError(
      'Finance company name must be at least 2 characters.',
      400
    );
  }
  if (!companyMobile) {
    throw new AppError(
      'Enter a valid 10-digit Indian mobile number for the company.',
      400
    );
  }
  if (companyAddress.length < 5) {
    throw new AppError('Company address must be at least 5 characters.', 400);
  }
  if (!logoCheck.valid) {
    throw new AppError(logoCheck.message, 400);
  }

  const adminFullName = String(adminInput.fullName || '').trim();
  const usernameCheck = validateUsername(adminInput.username);
  const adminMobile = normalizeIndianMobile(adminInput.mobile);
  const passwordError = validateStrongPassword(adminInput.password);

  if (adminFullName.length < 2) {
    throw new AppError('Admin full name must be at least 2 characters.', 400);
  }
  if (!usernameCheck.valid) {
    throw new AppError(usernameCheck.message, 400);
  }
  if (!adminMobile) {
    throw new AppError(
      'Enter a valid 10-digit Indian mobile number for the administrator.',
      400
    );
  }
  if (passwordError) {
    throw new AppError(passwordError, 400);
  }

  const passwordHash = await bcrypt.hash(
    String(adminInput.password),
    BCRYPT_SALT_ROUNDS
  );

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Exclusive row lock on system_settings prevents concurrent/repeated setup
    const initState = await systemSettingsModel.getInitializationState(
      { forUpdate: true },
      conn
    );
    if (initState.isInitialized) {
      throw new AppError(
        'Initial setup has already been completed and is permanently locked.',
        409
      );
    }

    const adminAlreadyExists = await userModel.findAdminExists(
      { forUpdate: true },
      conn
    );
    if (adminAlreadyExists) {
      throw new AppError(
        'Initial setup has already been completed and is permanently locked.',
        409
      );
    }

    const companyId = await companyModel.createCompany(
      {
        companyName,
        branchName,
        mobileNumber: companyMobile,
        address: companyAddress,
        logoData: logoCheck.dataUrl,
        logoMimeType: logoCheck.mimeType,
      },
      conn
    );

    const adminId = await userModel.createUser(
      {
        companyId,
        fullName: adminFullName,
        username: usernameCheck.value,
        mobileNumber: adminMobile,
        passwordHash,
        role: 'Admin',
        status: 'Active',
      },
      conn
    );

    await companyModel.setPrimaryAdminUserId(companyId, adminId, conn);

    await seedCompanyDefaults(companyId, conn, {
      claimUnownedMasterRows: true,
    });

    // Permanently mark installation initialized inside the same atomic transaction
    await systemSettingsModel.markSystemInitialized(conn);

    await conn.commit();

    return {
      isInitialized: true,
      setupLocked: true,
      company: {
        id: companyId,
        name: companyName,
        branchName,
      },
      admin: {
        id: adminId,
        fullName: adminFullName,
        username: usernameCheck.value,
        role: 'Admin',
        status: 'Active',
      },
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError('Username or mobile number already exists.', 409);
    }
    if (error && error.code === 'ER_LOCK_DEADLOCK') {
      throw new AppError(
        'Initial setup has already been completed or is in progress.',
        409
      );
    }
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  getSetupStatus,
  initializeSystem,
};
