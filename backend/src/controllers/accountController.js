const accountService = require('../services/accountService');

async function getOverview(req, res) {
  const data = await accountService.getOverview({ auth: req.auth });
  res.status(200).json(data);
}

async function getTransactions(req, res) {
  const data = await accountService.getTransactions({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getProfitLoss(req, res) {
  const data = await accountService.getProfitLoss({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getCashAndBank(req, res) {
  const data = await accountService.getCashAndBank({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function recordIncome(req, res) {
  const entry = await accountService.recordIncome({
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: `Income recorded (${entry.transactionCode}).`,
    transaction: entry,
  });
}

async function recordExpense(req, res) {
  const entry = await accountService.recordExpense({
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: `Expense recorded (${entry.transactionCode}).`,
    transaction: entry,
  });
}

async function createAccount(req, res) {
  const account = await accountService.createAccount({
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: `Account "${account.accountName}" created.`,
    account,
  });
}

async function deposit(req, res) {
  const entry = await accountService.recordCashMovement({
    type: 'Deposit',
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: `Deposit recorded (${entry.transactionCode}).`,
    transaction: entry,
  });
}

async function withdraw(req, res) {
  const entry = await accountService.recordCashMovement({
    type: 'Withdrawal',
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: `Withdrawal recorded (${entry.transactionCode}).`,
    transaction: entry,
  });
}

async function transferMoney(req, res) {
  const entry = await accountService.transferMoney({
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: `Transferred successfully (${entry.transactionCode}).`,
    transaction: entry,
  });
}

module.exports = {
  getOverview,
  getTransactions,
  getProfitLoss,
  getCashAndBank,
  recordIncome,
  recordExpense,
  createAccount,
  deposit,
  withdraw,
  transferMoney,
};
