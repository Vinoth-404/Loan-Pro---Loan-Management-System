const customerSupportService = require('../services/customerSupportService');

async function listSupportRequests(req, res) {
  const data = await customerSupportService.listSupportRequests({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function createSupportRequest(req, res) {
  const data = await customerSupportService.createSupportRequest({
    payload: req.body,
    auth: req.auth,
  });
  res.status(201).json(data);
}

async function getSupportRequestDetails(req, res) {
  const data = await customerSupportService.getSupportRequestDetails({
    requestId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function updateSupportRequest(req, res) {
  const data = await customerSupportService.updateSupportRequest({
    requestId: req.params.id,
    payload: req.body,
    auth: req.auth,
  });
  res.status(200).json(data);
}

module.exports = {
  listSupportRequests,
  createSupportRequest,
  getSupportRequestDetails,
  updateSupportRequest,
};
