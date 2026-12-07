const dashboardService = require('../services/dashboardService');

async function getOverview(_req, res) {
  const data = await dashboardService.getAdminDashboardSummary();
  res.status(200).json(data);
}

module.exports = { getOverview };
