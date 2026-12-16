const userModel = require('../models/userModel');
const { verifyAccessToken } = require('../utils/tokens');
const { AppError } = require('../utils/validation');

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

    if (
      payload.tokenVersion !== undefined &&
      Number(payload.tokenVersion) !== Number(user.token_version || 0)
    ) {
      return next(new AppError('Invalid or expired access token.', 401));
    }

    req.auth = {
      userId: user.id,
      role: user.role,
      status: user.status,
      companyId: user.company_id || null,
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { authenticate };
