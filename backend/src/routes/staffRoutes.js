const express = require('express');
const staffController = require('../controllers/staffController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const router = express.Router();

router.use(authenticate);

router.get('/', requirePermission('staff.view'), staffController.listStaff);
router.get(
  '/:id',
  requirePermission('staff.view'),
  staffController.getStaffDetails
);
router.post('/', requirePermission('staff.create'), staffController.createStaff);
router.put('/:id', requirePermission('staff.edit'), staffController.updateStaff);
router.patch(
  '/:id/status',
  requirePermission('staff.toggle_status'),
  staffController.updateStaffStatus
);
router.post(
  '/:id/temporary-password',
  authorizeRoles('Admin'),
  staffController.ensureTemporaryPassword
);
router.post(
  '/:id/reset-password',
  authorizeRoles('Admin'),
  staffController.resetTemporaryPassword
);

module.exports = router;
