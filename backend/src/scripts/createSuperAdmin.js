const readline = require('readline');
const bcrypt = require('bcrypt');
const { pool, closeDatabasePool } = require('../config/db');
const { initializeDatabaseSchema } = require('../config/schema');
const {
  AppError,
  validateStrongPassword,
  validateUsername,
} = require('../utils/validation');

const BCRYPT_SALT_ROUNDS = 12;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateSuperAdminEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!email || email.length > 150 || !EMAIL_REGEX.test(email)) {
    return null;
  }
  return email;
}

/**
 * Provision the one-time platform Super Admin account.
 * Enforces both transactional FOR UPDATE checks and database-level singleton
 * uniqueness (`singleton_key = 1`) so duplicate initial accounts cannot be created.
 */
async function createInitialSuperAdmin(
  { fullName, username, email, password, confirmPassword },
  targetPool = pool
) {
  const trimmedName = String(fullName || '').trim().replace(/\s+/g, ' ');
  const usernameCheck = validateUsername(username);
  const normalizedEmail = validateSuperAdminEmail(email);
  const rawPassword = String(password || '');
  const passwordError = validateStrongPassword(rawPassword);

  if (trimmedName.length < 2 || trimmedName.length > 120) {
    throw new AppError(
      'Super Admin full name must be between 2 and 120 characters.',
      400
    );
  }
  if (!usernameCheck.valid) {
    throw new AppError(usernameCheck.message, 400);
  }
  if (!normalizedEmail) {
    throw new AppError('Enter a valid email address for the Super Admin.', 400);
  }
  if (passwordError) {
    throw new AppError(passwordError, 400);
  }
  if (
    confirmPassword !== undefined &&
    String(confirmPassword) !== rawPassword
  ) {
    throw new AppError('Passwords do not match.', 400);
  }

  const passwordHash = await bcrypt.hash(rawPassword, BCRYPT_SALT_ROUNDS);
  const conn = await targetPool.getConnection();

  try {
    await conn.beginTransaction();

    const [existingRows] = await conn.query(
      'SELECT id FROM super_admins LIMIT 1 FOR UPDATE'
    );
    if (existingRows.length > 0) {
      throw new AppError(
        'A platform Super Admin account already exists. Duplicate initial provisioning is disabled.',
        409
      );
    }

    const [result] = await conn.query(
      `INSERT INTO super_admins (
        singleton_key, full_name, username, email, password_hash, status
      ) VALUES (1, ?, ?, ?, ?, 'Active')`,
      [trimmedName, usernameCheck.value, normalizedEmail, passwordHash]
    );

    await conn.commit();

    return {
      id: result.insertId,
      fullName: trimmedName,
      username: usernameCheck.value,
      email: normalizedEmail,
      role: 'Super Admin',
      status: 'Active',
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError(
        'A platform Super Admin account already exists. Duplicate initial provisioning is disabled.',
        409
      );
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
    if (token === '--password' || token.startsWith('--password=')) {
      throw new AppError(
        'Passing --password as a CLI argument is disallowed for security. Enter password interactively or use SUPER_ADMIN_PASSWORD in non-interactive shells.',
        400
      );
    }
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

function promptMaskedPassword(question) {
  if (!process.stdin.isTTY) {
    return Promise.reject(
      new AppError(
        'Interactive TTY unavailable. Provide SUPER_ADMIN_PASSWORD via environment variable.',
        400
      )
    );
  }

  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(question);

    const wasRaw = Boolean(stdin.isRaw);
    stdin.resume();
    stdin.setRawMode(true);

    let buffer = '';

    const cleanup = () => {
      stdin.removeListener('data', onData);
      try {
        stdin.setRawMode(wasRaw);
      } catch {
        // Ignore raw mode restore errors
      }
      stdin.pause();
    };

    const onData = (chunk) => {
      const str = chunk.toString('utf8');
      for (const ch of str) {
        if (ch === '\r' || ch === '\n') {
          stdout.write('\n');
          cleanup();
          resolve(buffer);
          return;
        }
        if (ch === '\u0003') {
          stdout.write('\n');
          cleanup();
          reject(new AppError('Super Admin setup cancelled.', 400));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (buffer.length > 0) {
            buffer = buffer.slice(0, -1);
            stdout.write('\b \b');
          }
          continue;
        }
        if (ch >= ' ') {
          buffer += ch;
          stdout.write('*');
        }
      }
    };

    stdin.on('data', onData);
  });
}

async function runCli() {
  const schemaRes = await initializeDatabaseSchema();
  if (!schemaRes.initialized) {
    console.error(`Database unavailable (${schemaRes.code}).`);
    process.exit(1);
  }

  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Super Admin setup failed: ${error.message}`);
    await closeDatabasePool().catch(() => {});
    process.exit(1);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const fullName =
      args['full-name'] ||
      process.env.SUPER_ADMIN_FULL_NAME ||
      (await promptLine(rl, 'Super Admin Full Name: '));
    const username =
      args.username ||
      process.env.SUPER_ADMIN_USERNAME ||
      (await promptLine(rl, 'Super Admin Username: '));
    const email =
      args.email ||
      process.env.SUPER_ADMIN_EMAIL ||
      (await promptLine(rl, 'Super Admin Email: '));

    rl.close();

    let password = process.env.SUPER_ADMIN_PASSWORD || '';
    let confirmPassword = password;
    if (!password) {
      password = await promptMaskedPassword('Super Admin Password (masked): ');
      confirmPassword = await promptMaskedPassword(
        'Confirm Super Admin Password (masked): '
      );
    }

    const created = await createInitialSuperAdmin({
      fullName,
      username,
      email,
      password,
      confirmPassword,
    });

    console.log(
      `Platform Super Admin created successfully for username "${created.username}" (id=${created.id}).`
    );
  } catch (error) {
    rl.close();
    console.error(`Super Admin setup failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await closeDatabasePool().catch(() => {});
  }
}

if (require.main === module) {
  runCli();
}

module.exports = { createInitialSuperAdmin, validateSuperAdminEmail };
