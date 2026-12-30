const express = require('express');
const loanController = require('../controllers/loanController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');

const router = express.Router();

router.use(authenticate);

// Loan creation metadata & schedule preview
router.get(
  '/meta',
  requirePermission('loans.view', { allowCustomerOwnData: true }),
  loanController.getMeta
);
router.get(
  '/customers',
  requirePermission('loans.create'),
  loanController.searchCustomers
);
router.post(
  '/preview-schedule',
  requirePermission('loans.create'),
  loanController.previewSchedule
);

// Loan listing, creation & detail endpoints
router.get(
  '/',
  requirePermission('loans.view', { allowCustomerOwnData: true }),
  loanController.listLoans
);
router.post('/', requirePermission('loans.create'), loanController.createLoan);

router.get(
  '/:id/statement/pdf',
  requirePermission('loans.view', { allowCustomerOwnData: true }),
  loanController.downloadStatementPdf
);
router.get(
  '/:id',
  requirePermission('loans.view', { allowCustomerOwnData: true }),
  loanController.getLoanDetails
);
router.put(
  '/:id',
  requirePermission('loans.edit'),
  loanController.updateLoanDraft
);
router.patch(
  '/:id/collector',
  requirePermission('loans.edit'),
  loanController.assignCollector
);

// Workflow state transitions
router.post(
  '/:id/submit',
  requirePermission('loans.create'),
  loanController.submitLoan
);
router.post(
  '/:id/approve',
  requirePermission('loans.edit'),
  loanController.approveLoan
);
router.post(
  '/:id/reject',
  requirePermission('loans.edit'),
  loanController.rejectLoan
);
router.post(
  '/:id/cancel',
  requirePermission('loans.toggle_status'),
  loanController.cancelLoan
);
router.post(
  '/:id/disbursement-pending',
  requirePermission('loans.edit'),
  loanController.moveToDisbursementPending
);
router.post(
  '/:id/disburse',
  requirePermission('loans.edit'),
  loanController.disburseLoan
);
router.post(
  '/:id/activate',
  requirePermission('loans.edit'),
  loanController.activateLoan
);
router.post(
  '/:id/correction',
  requirePermission('loans.edit'),
  loanController.applyCorrection
);

// Collateral & disbursement supporting files
router.post(
  '/:id/collaterals',
  requirePermission('loans.create'),
  loanController.addCollateral
);
router.patch(
  '/:id/collaterals/:collateralId/verify',
  requirePermission('loans.edit'),
  loanController.verifyCollateral
);
router.get(
  '/:id/collaterals/:collateralId/file',
  requirePermission('loans.view', { allowCustomerOwnData: true }),
  loanController.viewCollateralFile
);
router.get(
  '/:id/disbursement/proof',
  requirePermission('loans.view', { allowCustomerOwnData: true }),
  loanController.viewDisbursementProof
);

module.exports = router;
