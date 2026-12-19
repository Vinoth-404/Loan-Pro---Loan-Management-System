const {
  CUSTOMER_OWN_DATA_PERMISSIONS,
} = require('../config/permissionCatalog');
const rolePermissionModel = require('../models/rolePermissionModel');
const { AppError } = require('../utils/validation');

/**
 * Enforce live MySQL role permissions while strictly preserving:
 * - Admin unconditional full access
 * - Customer strict own-data-only boundaries
 */
function requirePermission(permissionKey, { allowCustomerOwnData = false } = {}) {
  return async (req, _res, next) => {
    if (!req.auth) {
      return next(new AppError('Authentication required.', 401));
    }

    const { role } = req.auth;

    if (role === 'Admin') {
      return next();
    }

    if (role === 'Customer') {
      if (
        allowCustomerOwnData &&
        CUSTOMER_OWN_DATA_PERMISSIONS.has(permissionKey)
      ) {
        req.auth.ownDataOnly = true;
        return next();
      }
      return next(
        new AppError(
          'Access denied. Customer accounts are restricted to their own data.',
          403
        )
      );
    }

    try {
      const granted = await rolePermissionModel.hasRolePermission(
        role,
        permissionKey,
        undefined,
        req.auth.companyId || null
      );
      if (!granted) {
        return next(
          new AppError(
            `Access denied. Missing required permission: ${permissionKey}.`,
            403
          )
        );
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { requirePermission };
