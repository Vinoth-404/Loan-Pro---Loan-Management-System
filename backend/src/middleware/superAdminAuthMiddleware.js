const superAdminModel = require('../models/superAdminModel');
const { verifyAccessToken } = require('../utils/tokens');
const { AppError } = require('../utils/validation');

/**
 * Authoritative platform-level authentication middleware for Super Admin APIs.
 * Rejects any tenant-scoped user JWTs (Company Admin, Manager, Collector, Customer).
 */
async function authenticateSuperAdmin(req, _res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return next(new AppError('Super Admin authentication required.', 401));
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return next(new AppError('Super Admin authentication required.', 401));
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(new AppError('Invalid or expired Super Admin access token.', 401));
  }

  if (payload.scope !== 'platform' || payload.role !== 'Super Admin') {
    return next(
      new AppError(
        'Access denied. Platform Super Admin authorization is required.',
        403
      )
    );
  }

  try {
    const sa = await superAdminModel.findSuperAdminById(Number(payload.sub));
    if (!sa) {
      return next(new AppError('Super Admin account no longer exists.', 401));
    }

    if (sa.status !== 'Active') {
      return next(new AppError('Super Admin account is inactive.', 403));
    }

    if (Number(payload.tokenVersion ?? 0) !== Number(sa.token_version || 0)) {
      return next(
        new AppError('Invalid or expired Super Admin access token.', 401)
      );
    }

    req.superAdmin = {
      id: sa.id,
      fullName: sa.full_name,
      username: sa.username,
      email: sa.email,
      role: 'Super Admin',
      scope: 'platform',
      status: sa.status,
    };

    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { authenticateSuperAdmin };
