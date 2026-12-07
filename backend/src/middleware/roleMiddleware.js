const { AppError } = require('../utils/validation');

function authorizeRoles(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.auth) {
      return next(new AppError('Authentication required.', 401));
    }

    if (!allowedRoles.includes(req.auth.role)) {
      return next(
        new AppError('Access denied. Insufficient role permissions.', 403)
      );
    }

    return next();
  };
}

module.exports = { authorizeRoles };
