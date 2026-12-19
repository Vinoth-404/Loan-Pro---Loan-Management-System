const companyModel = require('../models/companyModel');
const userModel = require('../models/userModel');
const { verifyAccessToken } = require('../utils/tokens');
const { AppError } = require('../utils/validation');

const FORCE_PASSWORD_CHANGE_ALLOWED_AUTH_PATHS = new Set([
  '/change-password',
  '/me',
  '/handoff',
]);

async function authenticate(req, _res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return next(new AppError('Authentication required.', 401));
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return next(new AppError('Authentication required.', 401));
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(new AppError('Invalid or expired access token.', 401));
  }

  if (payload.scope === 'platform' || payload.role === 'Super Admin') {
    return next(new AppError('Invalid or expired access token.', 401));
  }

  try {
    const user = await userModel.findUserById(Number(payload.sub));
    if (!user) {
      return next(new AppError('User account no longer exists.', 401));
    }

    if (user.status !== 'Active') {
      return next(
        new AppError(
          `Your account is currently ${user.status.toLowerCase()}.`,
          403
        )
      );
    }

    if (Number(payload.tokenVersion ?? 0) !== Number(user.token_version || 0)) {
      return next(new AppError('Invalid or expired access token.', 401));
    }

    let resolvedCompanyId = user.company_id ? Number(user.company_id) : null;
    let resolvedCompany = null;
    if (!resolvedCompanyId) {
      const companies = await companyModel.listCompanies();
      if (companies.length === 1) {
        resolvedCompany = companies[0];
        resolvedCompanyId = Number(companies[0].id);
      } else if (companies.length > 1) {
        return next(
          new AppError(
            'Account is not assigned to a company workspace.',
            403
          )
        );
      }
    } else {
      resolvedCompany = await companyModel.findCompanyById(resolvedCompanyId);
    }

    if (resolvedCompany?.status === 'Suspended') {
      return next(
        new AppError(
          'Your company account is currently suspended. Please contact platform support.',
          403
        )
      );
    }
    if (resolvedCompany?.status === 'Archived') {
      return next(
        new AppError(
          'Your company account has been archived and is no longer active.',
          403
        )
      );
    }

    if (Boolean(user.force_password_change)) {
      const isAllowedAuthFlow =
        req.baseUrl === '/api/auth' &&
        FORCE_PASSWORD_CHANGE_ALLOWED_AUTH_PATHS.has(req.path);
      if (!isAllowedAuthFlow) {
        return next(
          new AppError(
            'Password change required before accessing this resource.',
            403
          )
        );
      }
    }

    req.auth = {
      userId: user.id,
      role: user.role,
      status: user.status,
      companyId: resolvedCompanyId,
      forcePasswordChange: Boolean(user.force_password_change),
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { authenticate };
