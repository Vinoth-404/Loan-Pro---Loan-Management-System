const dashboardService = require('../services/dashboardService');

async function getOverview(req, res) {
  const data = await dashboardService.getAdminDashboardSummary({ auth: req.auth });
  res.status(200).json(data);
}

module.exports = { getOverview };
