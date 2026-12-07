const collectionService = require('../services/collectionService');

async function getOverview(req, res) {
  const data = await collectionService.getOverview({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getOverdueInstallments(req, res) {
  const data = await collectionService.getOverdueInstallments({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getPaymentHistory(req, res) {
  const data = await collectionService.getPaymentHistory({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getReceipt(req, res) {
  const data = await collectionService.getReceipt({
    receiptId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function recordPayment(req, res) {
  const data = await collectionService.recordPayment({
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: `Payment of ₹${Number(data.receipt.paymentAmount).toFixed(2)} recorded (Receipt ${data.receipt.receiptNumber}).`,
    ...data,
  });
}

async function assignCollector(req, res) {
  const data = await collectionService.assignLoanCollector({
    loanId: req.params.loanId,
    collectorId: req.body?.collectorId,
    reason: req.body?.reason,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: `Assigned ${data.assignedCollectorName} to ${data.loanCode}.`,
    ...data,
  });
}

module.exports = {
  getOverview,
  getOverdueInstallments,
  getPaymentHistory,
  getReceipt,
  recordPayment,
  assignCollector,
};
