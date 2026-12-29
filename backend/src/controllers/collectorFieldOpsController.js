const collectorFieldOpsService = require('../services/collectorFieldOpsService');

async function listVisits(req, res) {
  const data = await collectorFieldOpsService.listVisits({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function createVisit(req, res) {
  const data = await collectorFieldOpsService.createVisit({
    payload: req.body,
    auth: req.auth,
  });
  res.status(201).json(data);
}

async function completeVisitFollowUp(req, res) {
  const data = await collectorFieldOpsService.completeVisitFollowUp({
    visitId: req.params.id,
    payload: req.body,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function listPromises(req, res) {
  const data = await collectorFieldOpsService.listPromises({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function createPromise(req, res) {
  const data = await collectorFieldOpsService.createPromise({
    payload: req.body,
    auth: req.auth,
  });
  res.status(201).json(data);
}

async function cancelPromise(req, res) {
  const data = await collectorFieldOpsService.cancelPromise({
    promiseId: req.params.id,
    payload: req.body,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function listTargets(req, res) {
  const data = await collectorFieldOpsService.listTargets({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function setTarget(req, res) {
  const data = await collectorFieldOpsService.setTarget({
    payload: req.body,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getPerformanceOverview(req, res) {
  const data = await collectorFieldOpsService.getPerformanceOverview({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getPerformanceReport(req, res) {
  const data = await collectorFieldOpsService.getPerformanceReport({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getSettlementPreview(req, res) {
  const data = await collectorFieldOpsService.getSettlementPreview({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function listSettlements(req, res) {
  const data = await collectorFieldOpsService.listSettlements({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getSettlementDetails(req, res) {
  const data = await collectorFieldOpsService.getSettlementDetails({
    settlementId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function saveOrSubmitSettlement(req, res) {
  const data = await collectorFieldOpsService.saveOrSubmitSettlement({
    payload: req.body,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function reviewSettlement(req, res) {
  const data = await collectorFieldOpsService.reviewSettlement({
    settlementId: req.params.id,
    payload: req.body,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function adjustApprovedSettlement(req, res) {
  const data = await collectorFieldOpsService.adjustApprovedSettlement({
    settlementId: req.params.id,
    payload: req.body,
    auth: req.auth,
  });
  res.status(200).json(data);
}

module.exports = {
  listVisits,
  createVisit,
  completeVisitFollowUp,
  listPromises,
  createPromise,
  cancelPromise,
  listTargets,
  setTarget,
  getPerformanceOverview,
  getPerformanceReport,
  getSettlementPreview,
  listSettlements,
  getSettlementDetails,
  saveOrSubmitSettlement,
  reviewSettlement,
  adjustApprovedSettlement,
};
