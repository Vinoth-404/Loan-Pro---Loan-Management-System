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
  const hasAssignedCollectorKey = Object.prototype.hasOwnProperty.call(
    req.body || {},
    'assignedCollectorId'
  );
  const collectorId = hasAssignedCollectorKey
    ? req.body.assignedCollectorId
    : req.body?.collectorId;
  const reason = req.body?.remarks ?? req.body?.reason;

  const data = await collectionService.assignLoanCollector({
    loanId: req.params.loanId,
    collectorId,
    reason,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: data.assignedCollectorName
      ? `Assigned ${data.assignedCollectorName} to ${data.loanCode}.`
      : `Collector assignment removed for ${data.loanCode}.`,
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
