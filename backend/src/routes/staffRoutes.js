const express = require('express');
const staffController = require('../controllers/staffController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');

const router = express.Router();

router.use(authenticate);

router.get('/', requirePermission('staff.view'), staffController.listStaff);
router.post(
  '/generate-password',
  requirePermission('staff.create'),
  staffController.generatePassword
);
router.get(
  '/:id',
  requirePermission('staff.view'),
  staffController.getStaffDetails
);
router.post('/', requirePermission('staff.create'), staffController.createStaff);
router.put('/:id', requirePermission('staff.edit'), staffController.updateStaff);
router.post(
  '/:id/credentials/reset',
  requirePermission('staff.edit'),
  staffController.resetStaffCredentials
);
router.patch(
  '/:id/status',
  requirePermission('staff.toggle_status'),
  staffController.updateStaffStatus
);

module.exports = router;
