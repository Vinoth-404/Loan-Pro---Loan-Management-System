const express = require('express');
const superAdminController = require('../controllers/superAdminController');
const { createRateLimiter } = require('../middleware/rateLimitMiddleware');
const {
  authenticateSuperAdmin,
} = require('../middleware/superAdminAuthMiddleware');

const router = express.Router();

const superAdminLoginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message:
    'Too many Super Admin login attempts. Please wait a few minutes and try again.',
  keyPrefix: 'super-admin-login',
});

const superAdminPasswordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message:
    'Too many password change attempts. Please wait a few minutes and try again.',
  keyGenerator: (req) => `sa-pwd:${req.superAdmin?.id || req.ip}`,
});

// Dedicated platform Super Admin authentication endpoints
router.post('/auth/login', superAdminLoginLimiter, superAdminController.login);
router.post('/auth/refresh', superAdminController.refresh);
router.post('/auth/logout', superAdminController.logout);
router.get('/auth/me', authenticateSuperAdmin, superAdminController.me);

// Platform company administration endpoints (strictly Super Admin only)
router.use(authenticateSuperAdmin);

router.get('/dashboard', superAdminController.getDashboard);
router.get('/companies', superAdminController.listCompanies);
router.get('/companies/:id', superAdminController.getCompanyDetail);
router.patch('/companies/:id/status', superAdminController.updateCompanyStatus);
router.get(
  '/companies/:id/deletion-eligibility',
  superAdminController.getCompanyDeletionEligibility
);
router.get('/companies/:id/export', superAdminController.exportClosedCompanyData);
router.patch(
  '/companies/:id/legal-hold',
  superAdminController.updateCompanyLegalHold
);
router.post(
  '/companies/:id/permanent-delete',
  superAdminController.permanentlyDeleteCompany
);

// Platform Super Admin Company Closure Requests endpoints
router.get('/closure-requests', superAdminController.listClosureRequests);
router.get(
  '/closure-requests/:id',
  superAdminController.getClosureRequestDetail
);
router.post(
  '/closure-requests/:id/approve',
  superAdminController.approveClosureRequest
);
router.post(
  '/closure-requests/:id/reject',
  superAdminController.rejectClosureRequest
);

// Platform Super Admin Account Deletion Requests review endpoints
router.get('/deletion-requests', superAdminController.listDeletionRequests);
router.get(
  '/deletion-requests/:id',
  superAdminController.getDeletionRequestDetail
);
router.post(
  '/deletion-requests/:id/approve',
  superAdminController.approveDeletionRequest
);
router.post(
  '/deletion-requests/:id/reject',
  superAdminController.rejectDeletionRequest
);

// Platform Super Admin Settings endpoints
router.get('/settings/profile', superAdminController.getSettingsProfile);
router.put('/settings/profile', superAdminController.updateSettingsProfile);
router.get(
  '/settings/retention-policy',
  superAdminController.getRetentionPolicy
);
router.put(
  '/settings/retention-policy',
  superAdminController.updateRetentionPolicy
);
router.patch(
  '/settings/password',
  superAdminPasswordLimiter,
  superAdminController.changeSettingsPassword
);

module.exports = router;
