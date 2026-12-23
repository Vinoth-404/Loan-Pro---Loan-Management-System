const companyClosureService = require('../services/companyClosureService');

async function getWorkspace(req, res) {
  const data = await companyClosureService.getCompanyClosureWorkspace({
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function submitRequest(req, res) {
  const request = await companyClosureService.submitClosureRequest({
    auth: req.auth,
    payload: req.body,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message:
      'Company closure request submitted successfully. Your company remains operational until reviewed by Super Admin.',
    request,
  });
}

async function withdrawRequest(req, res) {
  const request = await companyClosureService.withdrawClosureRequest({
    requestId: req.params.id,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: 'Company closure request withdrawn.',
    request,
  });
}

async function acknowledgeRejection(req, res) {
  const request = await companyClosureService.acknowledgeRejection({
    requestId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json({ request });
}

async function downloadCompanyExport(req, res) {
  const result = await companyClosureService.exportCompanyDataForAdmin({
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${result.fileName}"`
  );
  res.setHeader('X-Export-Checksum', result.checksum);
  res.status(200).send(result.jsonString);
}

module.exports = {
  getWorkspace,
  submitRequest,
  withdrawRequest,
  acknowledgeRejection,
  downloadCompanyExport,
};
