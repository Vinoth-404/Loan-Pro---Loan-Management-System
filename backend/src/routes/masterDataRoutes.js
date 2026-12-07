const express = require('express');
const masterDataController = require('../controllers/masterDataController');
const rolePermissionRoutes = require('./rolePermissionRoutes');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');

const router = express.Router();

// Admin-only Role & Permission Management routes (must precede /:category)
router.use('/roles', rolePermissionRoutes);

// Permission-enforced Master Data CRUD routes
router.use(authenticate);

router.get(
  '/categories',
  requirePermission('master_data.view'),
  masterDataController.getCategories
);
router.get(
  '/:category',
  requirePermission('master_data.view'),
  masterDataController.listRecords
);
router.post(
  '/:category',
  requirePermission('master_data.create'),
  masterDataController.createRecord
);
router.put(
  '/:category/:id',
  requirePermission('master_data.edit'),
  masterDataController.updateRecord
);
router.patch(
  '/:category/:id/status',
  requirePermission('master_data.toggle_status'),
  masterDataController.updateRecordStatus
);

module.exports = router;
