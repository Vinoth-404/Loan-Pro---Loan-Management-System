const express = require('express');
const accountController = require('../controllers/accountController');
const { authenticate } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/permissionMiddleware');

const router = express.Router();

router.use(authenticate);

// Accounts overview, transactions & profit/loss
router.get(
  '/overview',
  requirePermission('accounts.view'),
  accountController.getOverview
);
router.get(
  '/transactions',
  requirePermission('accounts.view'),
  accountController.getTransactions
);
router.get(
  '/profit-loss',
  requirePermission('accounts.view'),
  accountController.getProfitLoss
);

// Record Income & Expenses
router.post(
  '/income',
  requirePermission('accounts.create'),
  accountController.recordIncome
);
router.post(
  '/expenses',
  requirePermission('accounts.create'),
  accountController.recordExpense
);

module.exports = router;
