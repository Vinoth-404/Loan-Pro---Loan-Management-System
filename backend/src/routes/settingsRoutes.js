const express = require('express');
const settingsController = require('../controllers/settingsController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const router = express.Router();

// Non-sensitive runtime display preferences (companyName, currency, dateFormat, financialYear)
router.get('/preferences', authenticate, settingsController.getPreferences);

router.use(authenticate);

// Module Settings routes (Admin always allowed; Manager/staff controlled via Role Permissions)
router.get('/', requirePermission('settings.view'), settingsController.getSettings);
router.put('/company', requirePermission('settings.edit'), settingsController.updateCompanyProfile);
router.put('/business', requirePermission('settings.edit'), settingsController.updateBusinessSettings);

// Own password change requires settings.view (Admin always allowed)
router.post(
  '/security/change-password',
  requirePermission('settings.view'),
  settingsController.changePassword
);

// Backup & Restore remain strictly Admin-only
router.get('/backup', authorizeRoles('Admin'), settingsController.downloadBackup);
router.post('/backup/restore', authorizeRoles('Admin'), settingsController.restoreBackup);

module.exports = router;
