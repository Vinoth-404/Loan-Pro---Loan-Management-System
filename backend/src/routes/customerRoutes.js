const express = require('express');
const customerController = require('../controllers/customerController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');
const rolePermissionModel = require('../models/rolePermissionModel');
const { AppError } = require('../utils/validation');

const allowSelfCustomerOrStaffCreate = (req, res, next) => {
  if (req.auth?.role === 'Customer') {
    return next();
  }
  return requirePermission('customers.create')(req, res, next);
};

const allowCustomerKycUpload = async (req, _res, next) => {
  if (!req.auth) {
    return next(new AppError('Authentication required.', 401));
  }
  const { role } = req.auth;
  if (role === 'Admin') {
    return next();
  }
  if (role === 'Customer') {
    return next(
      new AppError(
        'Access denied. Customer accounts are restricted to their own data.',
        403
      )
    );
  }
  try {
    const [canCreate, canEdit] = await Promise.all([
      rolePermissionModel.hasRolePermission(role, 'customers.create', undefined, req.auth.companyId || null),
      rolePermissionModel.hasRolePermission(role, 'customers.edit', undefined, req.auth.companyId || null),
    ]);
    if (!canCreate && !canEdit) {
      return next(
        new AppError(
          'Access denied. Missing required permission: customers.create or customers.edit.',
          403
        )
      );
    }
    return next();
  } catch (error) {
    return next(error);
  }
};

const requireAdminOrManagerPermission =
  (permissionKeys = []) =>
  async (req, _res, next) => {
    if (!req.auth) {
      return next(new AppError('Authentication required.', 401));
    }
    const { role } = req.auth;
    if (role === 'Admin') {
      return next();
    }
    if (role !== 'Manager') {
      return next(
        new AppError(
          'Access denied. Only Admin or authorized Manager users can manage customer login credentials.',
          403
        )
      );
    }
    try {
      const checks = await Promise.all(
        permissionKeys.map((key) =>
          rolePermissionModel.hasRolePermission(role, key, undefined, req.auth.companyId || null)
        )
      );
      if (!checks.some(Boolean)) {
        return next(
          new AppError(
            `Access denied. Missing required Manager permission: ${permissionKeys.join(' or ')}.`,
            403
          )
        );
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };

const router = express.Router();

router.use(authenticate);

// Self-service own-data endpoints for logged-in Customers
router.get(
  '/me',
  requirePermission('customers.view', { allowCustomerOwnData: true }),
  customerController.getOwnProfile
);
router.put(
  '/me',
  requirePermission('customers.view', { allowCustomerOwnData: true }),
  customerController.updateOwnProfile
);

// Staff & Admin Customer list / creation / profile management
router.get(
  '/',
  requirePermission('customers.view'),
  customerController.listCustomers
);
router.post(
  '/',
  requirePermission('customers.create'),
  customerController.createCustomer
);

router.get(
  '/:id',
  requirePermission('customers.view', { allowCustomerOwnData: true }),
  customerController.getCustomerProfile
);
router.put(
  '/:id',
  requirePermission('customers.edit'),
  customerController.updateCustomer
);
router.patch(
  '/:id/status',
  requirePermission('customers.toggle_status'),
  customerController.updateCustomerStatus
);
router.get(
  '/:id/login-credentials',
  requireAdminOrManagerPermission(['customers.view']),
  customerController.getLoginCredentials
);
router.post(
  '/:id/login-credentials',
  requireAdminOrManagerPermission(['customers.create', 'customers.edit']),
  customerController.generateLoginCredentials
);
router.post(
  '/:id/reset-password',
  requireAdminOrManagerPermission(['customers.edit']),
  customerController.resetCustomerPassword
);

// KYC Documents (Master Data Document Types + private secure file storage)
router.post(
  '/:id/kyc',
  allowCustomerKycUpload,
  customerController.uploadKycDocument
);
router.put(
  '/:id/kyc/:docId',
  allowCustomerKycUpload,
  customerController.replaceKycDocument
);
router.post(
  '/:id/kyc/submit',
  allowCustomerKycUpload,
  customerController.submitKycForVerification
);
router.get(
  '/:id/kyc/:docId/file',
  requirePermission('customers.view', { allowCustomerOwnData: true }),
  customerController.viewKycDocumentFile
);
router.patch(
  '/:id/kyc/:docId/verify',
  authorizeRoles('Admin'),
  customerController.verifyKycDocument
);
router.patch(
  '/:id/kyc/:docId/approve',
  authorizeRoles('Admin'),
  customerController.verifyKycDocument
);
router.patch(
  '/:id/kyc/:docId/reject',
  authorizeRoles('Admin'),
  customerController.rejectKycDocument
);

// Collector assignment & reassignment
router.put(
  '/:id/collector',
  requirePermission('customers.edit'),
  customerController.assignCollector
);

// Automatic Aadhaar Offline KYC Verification (Consent, QR, Name & Face Match, Admin Review, Purge)
router.post(
  '/:id/aadhaar-kyc',
  allowSelfCustomerOrStaffCreate,
  customerController.submitAadhaarKyc
);
router.get(
  '/:id/aadhaar-kyc/:verificationId/file',
  requirePermission('customers.view', { allowCustomerOwnData: true }),
  customerController.viewAadhaarKycFile
);
router.patch(
  '/:id/aadhaar-kyc/:verificationId/review',
  authorizeRoles('Admin'),
  customerController.reviewAadhaarKyc
);
router.delete(
  '/:id/aadhaar-kyc/:verificationId/documents',
  authorizeRoles('Admin'),
  customerController.purgeAadhaarKycDocuments
);

module.exports = router;
