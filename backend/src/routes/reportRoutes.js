const express = require('express');
const reportController = require('../controllers/reportController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');

const router = express.Router();

router.use(authenticate);

router.get('/', requirePermission('reports.view'), reportController.getCatalog);
router.get(
  '/:reportKey/export',
  requirePermission('reports.export'),
  reportController.exportReport
);
router.get(
  '/:reportKey',
  requirePermission('reports.view'),
  reportController.getReport
);

module.exports = router;
