const masterDataService = require('../services/masterDataService');

async function getCategories(req, res) {
  const [categories, actorPermissions] = await Promise.all([
    masterDataService.getCategories(),
    masterDataService.getActorMasterDataPermissions(req.auth),
  ]);
  res.status(200).json({ categories, actorPermissions });
}

async function listRecords(req, res) {
  const result = await masterDataService.listCategoryRecords(
    req.params.category,
    req.query,
    req.auth
  );
  res.status(200).json(result);
}

async function createRecord(req, res) {
  const item = await masterDataService.createCategoryRecord(
    req.params.category,
    req.body,
    req.auth.userId
  );
  res.status(201).json({
    message: 'Master data record created successfully.',
    item,
  });
}

async function updateRecord(req, res) {
  const item = await masterDataService.updateCategoryRecord(
    req.params.category,
    req.params.id,
    req.body,
    req.auth.userId
  );
  res.status(200).json({
    message: 'Master data record updated successfully.',
    item,
  });
}

async function updateRecordStatus(req, res) {
  const item = await masterDataService.toggleCategoryRecordStatus(
    req.params.category,
    req.params.id,
    req.body,
    req.auth.userId
  );
  res.status(200).json({
    message: item.isActive
      ? 'Master data record activated.'
      : 'Master data record deactivated.',
    item,
  });
}

module.exports = {
  getCategories,
  listRecords,
  createRecord,
  updateRecord,
  updateRecordStatus,
};
