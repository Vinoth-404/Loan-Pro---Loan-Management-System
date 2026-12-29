const express = require('express');
const collectorFieldOpsController = require('../controllers/collectorFieldOpsController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');
const { AppError } = require('../utils/validation');

const router = express.Router();

function requireSupervisoryRole(req, _res, next) {
  if (!req.auth) {
    return next(new AppError('Authentication required.', 401));
  }
  if (req.auth.role === 'Collector' || req.auth.role === 'Customer') {
    return next(
      new AppError(
        'Access denied. This action is restricted to authorized supervisory staff.',
        403
      )
    );
  }
  return next();
}

router.use(authenticate);

// Field Visits
router.get(
  '/visits',
  requirePermission('collections.view'),
  collectorFieldOpsController.listVisits
);
router.post(
  '/visits',
  requirePermission('collections.create'),
  collectorFieldOpsController.createVisit
);
router.patch(
  '/visits/:id/complete-followup',
  requirePermission('collections.create'),
  collectorFieldOpsController.completeVisitFollowUp
);

// Promise-to-Pay (PTP)
router.get(
  '/promises',
  requirePermission('collections.view'),
  collectorFieldOpsController.listPromises
);
router.post(
  '/promises',
  requirePermission('collections.create'),
  collectorFieldOpsController.createPromise
);
router.patch(
  '/promises/:id/cancel',
  requirePermission('collections.create'),
  collectorFieldOpsController.cancelPromise
);

// Daily Targets & Performance
router.get(
  '/targets',
  requirePermission('collections.view'),
  collectorFieldOpsController.listTargets
);
router.post(
  '/targets',
  requireSupervisoryRole,
  requirePermission('collections.edit'),
  collectorFieldOpsController.setTarget
);
router.get(
  '/performance/overview',
  requirePermission('collections.view'),
  collectorFieldOpsController.getPerformanceOverview
);
router.get(
  '/performance/report',
  requirePermission('reports.view'),
  collectorFieldOpsController.getPerformanceReport
);

// Daily Collection Settlement & Reconciliation
router.get(
  '/settlements/preview',
  requirePermission('collections.view'),
  collectorFieldOpsController.getSettlementPreview
);
router.get(
  '/settlements',
  requirePermission('collections.view'),
  collectorFieldOpsController.listSettlements
);
router.get(
  '/settlements/:id',
  requirePermission('collections.view'),
  collectorFieldOpsController.getSettlementDetails
);
router.post(
  '/settlements',
  requirePermission('collections.create'),
  collectorFieldOpsController.saveOrSubmitSettlement
);
router.patch(
  '/settlements/:id/review',
  requireSupervisoryRole,
  requirePermission('collections.edit'),
  collectorFieldOpsController.reviewSettlement
);
router.patch(
  '/settlements/:id/adjust',
  requireSupervisoryRole,
  requirePermission('collections.edit'),
  collectorFieldOpsController.adjustApprovedSettlement
);

module.exports = router;
