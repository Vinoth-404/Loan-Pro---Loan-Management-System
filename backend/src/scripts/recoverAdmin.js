const readline = require('readline');
const bcrypt = require('bcrypt');
const { pool, closeDatabasePool } = require('../config/db');
const { initializeDatabaseSchema } = require('../config/schema');
const {
  AppError,
  normalizeIndianMobile,
  validateStrongPassword,
  validateUsername,
} = require('../utils/validation');

const BCRYPT_SALT_ROUNDS = 12;

/**
 * Authorized CLI-only recovery for an initialized installation whose Admin
 * account is missing. Refuses to run if an active Admin already exists or
 * if the installation has never been initialized.
 */
async function recoverMissingAdmin(
  { fullName, username, mobile, password },
  targetPool = pool
) {
  const trimmedName = String(fullName || '').trim();
  const usernameCheck = validateUsername(username);
  const normalizedMobile = normalizeIndianMobile(mobile);
  const passwordError = validateStrongPassword(password);

  if (trimmedName.length < 2) {
    throw new AppError('Admin full name must be at least 2 characters.', 400);
  }
  if (!usernameCheck.valid) {
    throw new AppError(usernameCheck.message, 400);
  }
  if (!normalizedMobile) {
    throw new AppError(
      'Enter a valid 10-digit Indian mobile number for the recovery Admin.',
      400
    );
  }
  if (passwordError) {
    throw new AppError(passwordError, 400);
  }

  const passwordHash = await bcrypt.hash(String(password), BCRYPT_SALT_ROUNDS);
  const conn = await targetPool.getConnection();

  try {
    await conn.beginTransaction();

    const [settingRows] = await conn.query(
      `SELECT setting_value FROM system_settings WHERE setting_key = 'system_initialized' LIMIT 1 FOR UPDATE`
    );
    if (settingRows[0]?.setting_value !== 'true') {
      throw new AppError(
        'Installation is not initialized yet. Complete standard First-Time Setup instead.',
        409
      );
    }

    const [activeAdmins] = await conn.query(
      `SELECT id FROM users WHERE role = 'Admin' AND status = 'Active' LIMIT 1 FOR UPDATE`
    );
    if (activeAdmins.length > 0) {
      throw new AppError(
        'An active Admin account already exists. Recovery aborted.',
        409
      );
    }

    const [companyRows] = await conn.query(
      `SELECT id FROM companies ORDER BY id ASC LIMIT 1`
    );
    const companyId = companyRows[0]?.id || null;

    const [result] = await conn.query(
      `INSERT INTO users (
        company_id, full_name, username, mobile_number, password_hash, role, status
      ) VALUES (?, ?, ?, ?, ?, 'Admin', 'Active')`,
      [
        companyId,
        trimmedName,
        usernameCheck.value,
        normalizedMobile,
        passwordHash,
      ]
    );

    await conn.commit();

    return {
      id: result.insertId,
      username: usernameCheck.value,
      role: 'Admin',
      status: 'Active',
      companyId,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError('Username or mobile number already exists.', 409);
    }
    throw error;
  } finally {
    conn.release();
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--') && i + 1 < argv.length) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function promptLine(rl, question) {
  return new Promise((resolve) => rl.question(question, resolve));
}

async function runCli() {
  const schemaRes = await initializeDatabaseSchema();
  if (!schemaRes.initialized) {
    console.error(`Database unavailable (${schemaRes.code}).`);
    process.exit(1);
  }

  const args = parseArgs(process.argv.slice(2));
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const fullName =
      args['full-name'] || (await promptLine(rl, 'Recovery Admin Full Name: '));
    const username =
      args.username || (await promptLine(rl, 'Recovery Admin Username: '));
    const mobile =
      args.mobile || (await promptLine(rl, 'Recovery Admin 10-digit Mobile: '));
    const password =
      process.env.RECOVERY_ADMIN_PASSWORD ||
      (await promptLine(
        rl,
        'Recovery Admin Password (or set RECOVERY_ADMIN_PASSWORD env): '
      ));

    const created = await recoverMissingAdmin({
      fullName,
      username,
      mobile,
      password,
    });

    console.log(
      `Authorized Admin recovery completed for username "${created.username}" (id=${created.id}).`
    );
  } catch (error) {
    console.error(`Admin recovery failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    rl.close();
    await closeDatabasePool().catch(() => {});
  }
}

if (require.main === module) {
  runCli();
}

module.exports = { recoverMissingAdmin };
