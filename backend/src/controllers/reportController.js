const reportService = require('../services/reportService');

async function getCatalog(req, res) {
  const data = await reportService.getCatalog(req.auth);
  res.status(200).json(data);
}

async function getReport(req, res) {
  const data = await reportService.getReport(
    req.params.reportKey,
    req.query,
    req.auth
  );
  res.status(200).json(data);
}

async function exportReport(req, res) {
  const file = await reportService.exportReport(
    req.params.reportKey,
    req.query?.format || 'excel',
    req.query,
    req.auth
  );

  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${file.filename}"`
  );
  res.status(200).send(file.buffer);
}

module.exports = {
  getCatalog,
  getReport,
  exportReport,
};
