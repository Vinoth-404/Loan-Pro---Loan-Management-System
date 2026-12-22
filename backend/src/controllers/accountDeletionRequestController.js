const accountDeletionRequestService = require('../services/accountDeletionRequestService');

async function submitRequest(req, res) {
  const result = await accountDeletionRequestService.submitDeletionRequest({
    auth: req.auth,
    payload: req.body,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json(result);
}

async function getMyRequest(req, res) {
  const result = await accountDeletionRequestService.getMyDeletionRequest({
    auth: req.auth,
  });
  res.status(200).json(result);
}

async function cancelRequest(req, res) {
  const result = await accountDeletionRequestService.cancelMyDeletionRequest({
    requestId: req.params.id,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(result);
}

module.exports = {
  submitRequest,
  getMyRequest,
  cancelRequest,
};
