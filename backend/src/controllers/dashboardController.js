const dashboardService = require('../services/dashboardService');

async function getOverview(_req, res) {
  const data = await dashboardService.getAdminDashboardSummary();
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.status(200).json(data);
}

module.exports = { getOverview };
