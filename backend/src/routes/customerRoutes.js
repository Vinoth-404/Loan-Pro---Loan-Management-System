const express = require('express');
const customerController = require('../controllers/customerController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const allowSelfCustomerOrStaffCreate = (req, res, next) => {
  if (req.auth?.role === 'Customer') {
    return next();
  }
  return requirePermission('customers.create')(req, res, next);
};

const router = express.Router();

router.use(authenticate);

// Self-service own-data endpoint for logged-in Customers
router.get(
  '/me',
  requirePermission('customers.view', { allowCustomerOwnData: true }),
  customerController.getOwnProfile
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

// KYC Documents (Master Data Document Types + private secure file storage)
router.post(
  '/:id/kyc',
  requirePermission('customers.create'),
  customerController.uploadKycDocument
);
router.get(
  '/:id/kyc/:docId/file',
  requirePermission('customers.view', { allowCustomerOwnData: true }),
  customerController.viewKycDocumentFile
);
router.patch(
  '/:id/kyc/:docId/verify',
  requirePermission('customers.edit'),
  customerController.verifyKycDocument
);
router.patch(
  '/:id/kyc/:docId/approve',
  requirePermission('customers.edit'),
  customerController.verifyKycDocument
);
router.patch(
  '/:id/kyc/:docId/reject',
  requirePermission('customers.edit'),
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
