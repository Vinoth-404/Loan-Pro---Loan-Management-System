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

// Cash & Bank accounts, deposits, withdrawals & transfers
router.get(
  '/cash-bank',
  requirePermission('accounts.view'),
  accountController.getCashAndBank
);
router.post(
  '/cash-bank/accounts',
  requirePermission('accounts.create'),
  accountController.createAccount
);
router.post(
  '/cash-bank/deposit',
  requirePermission('accounts.create'),
  accountController.deposit
);
router.post(
  '/cash-bank/withdraw',
  requirePermission('accounts.create'),
  accountController.withdraw
);
router.post(
  '/cash-bank/transfer',
  requirePermission('accounts.create'),
  accountController.transferMoney
);

module.exports = router;
