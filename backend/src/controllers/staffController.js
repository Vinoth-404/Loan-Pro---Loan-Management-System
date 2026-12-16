const staffService = require('../services/staffService');

async function listStaff(req, res) {
  const data = await staffService.listStaff({
    search: req.query?.search,
    role: req.query?.role,
    status: req.query?.status,
    page: req.query?.page,
    limit: req.query?.limit,
    auth: req.auth,
  });

  res.status(200).json(data);
}

async function getStaffDetails(req, res) {
  const data = await staffService.getStaffDetails({
    staffId: req.params.id,
    auth: req.auth,
  });

  res.status(200).json(data);
}

async function createStaff(req, res) {
  const data = await staffService.createStaff({
    payload: req.body,
    actorUserId: req.auth.userId,
    actorCompanyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(201).json({
    message: `Staff member "${data.staff.fullName}" created successfully.`,
    ...data,
  });
}

async function updateStaff(req, res) {
  const data = await staffService.updateStaff({
    staffId: req.params.id,
    payload: req.body,
    actorUserId: req.auth.userId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Staff member "${data.staff.fullName}" updated successfully.`,
    ...data,
  });
}

async function updateStaffStatus(req, res) {
  const data = await staffService.updateStaffStatus({
    staffId: req.params.id,
    status: req.body?.status,
    actorUserId: req.auth.userId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Staff member "${data.staff.fullName}" is now ${data.staff.status}.`,
    ...data,
  });
}

async function generatePassword(req, res) {
  const data = staffService.generateTemporaryPasswordOption({
    auth: req.auth,
  });

  res.status(200).json(data);
}

async function resetStaffCredentials(req, res) {
  const data = await staffService.resetStaffCredentials({
    staffId: req.params.id,
    mode: req.body?.mode,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Temporary password generated for "${data.staff.fullName}". Staff member must change it on next login.`,
    ...data,
  });
}

module.exports = {
  listStaff,
  getStaffDetails,
  createStaff,
  updateStaff,
  updateStaffStatus,
  generatePassword,
  resetStaffCredentials,
};
