const setupService = require('../services/setupService');

async function getStatus(_req, res) {
  const status = await setupService.getSetupStatus();
  res.status(200).json(status);
}

async function initialize(req, res) {
  const result = await setupService.initializeSystem(req.body);
  res.status(201).json({
    message: 'Initial setup completed successfully.',
    ...result,
  });
}

module.exports = {
  getStatus,
  initialize,
};
