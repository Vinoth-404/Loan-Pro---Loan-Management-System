const express = require('express');
const dashboardController = require('../controllers/dashboardController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');
const { AppError } = require('../utils/validation');

const router = express.Router();

function requirePortalDashboardRole(req, _res, next) {
  if (!req.auth || req.auth.role === 'Collector' || req.auth.role === 'Customer') {
    return next(
      new AppError(
        'Access denied. Your role does not have access to this dashboard.',
        403
      )
    );
  }
  return next();
}

router.use(authenticate, requirePortalDashboardRole, requirePermission('dashboard.view'));

router.get('/overview', dashboardController.getOverview);

module.exports = router;
