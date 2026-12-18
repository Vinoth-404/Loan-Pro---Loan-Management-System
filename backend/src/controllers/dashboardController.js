const dashboardService = require('../services/dashboardService');

async function getOverview(req, res) {
  const data = await dashboardService.getAdminDashboardSummary({ auth: req.auth });
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.status(200).json(data);
}

module.exports = { getOverview };