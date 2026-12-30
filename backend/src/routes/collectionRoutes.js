const express = require('express');
const collectionController = require('../controllers/collectionController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');

const router = express.Router();

router.use(authenticate);

// Daily collection summary & installment due queue
router.get(
  '/',
  requirePermission('collections.view', { allowCustomerOwnData: true }),
  collectionController.getOverview
);

// Overdue installments report
router.get(
  '/overdue',
  requirePermission('collections.view', { allowCustomerOwnData: true }),
  collectionController.getOverdueInstallments
);

// Payment history ledger & printable receipt details
router.get(
  '/payments',
  requirePermission('collections.view', { allowCustomerOwnData: true }),
  collectionController.getPaymentHistory
);
router.post(
  '/payments',
  requirePermission('collections.create'),
  collectionController.recordPayment
);
router.get(
  '/payments/:id/receipt',
  requirePermission('collections.view', { allowCustomerOwnData: true }),
  collectionController.getReceipt
);
router.get(
  '/payments/:id/receipt/pdf',
  requirePermission('collections.view', { allowCustomerOwnData: true }),
  collectionController.downloadReceiptPdf
);

// Collector responsibility assignment on Loan (Admin-enforced)
router.patch(
  '/loans/:loanId/collector',
  requirePermission('collections.edit'),
  collectionController.assignCollector
);

module.exports = router;
