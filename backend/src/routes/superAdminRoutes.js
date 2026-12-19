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
router.put('/companies/:id', superAdminController.editCompany);
router.patch('/companies/:id/status', superAdminController.updateCompanyStatus);
router.post('/companies/:id/archive', superAdminController.archiveCompany);
router.post('/companies/:id/restore', superAdminController.restoreCompany);

module.exports = router;
