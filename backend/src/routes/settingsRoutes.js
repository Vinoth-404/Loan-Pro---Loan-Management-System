const express = require('express');
const settingsController = require('../controllers/settingsController');
const { authenticate } = require('../middleware/authMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const router = express.Router();

// Non-sensitive runtime display preferences (companyName, currency, dateFormat, financialYear)
router.get('/preferences', authenticate, settingsController.getPreferences);

// Strict Admin-only Settings management & backup/restore endpoints
router.use(authenticate, authorizeRoles('Admin'));

router.get('/', settingsController.getSettings);
router.put('/company', settingsController.updateCompanyProfile);
router.put('/business', settingsController.updateBusinessSettings);
router.post('/security/change-password', settingsController.changePassword);
router.get('/backup', settingsController.downloadBackup);
router.post('/backup/restore', settingsController.restoreBackup);

module.exports = router;
