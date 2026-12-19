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
    actorCompanyId: req.auth.companyId,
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
    actorCompanyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Staff member "${data.staff.fullName}" is now ${data.staff.status}.`,
    ...data,
  });
}

async function ensureTemporaryPassword(req, res) {
  const data = await staffService.ensureStaffTemporaryPassword({
    staffId: req.params.id,
    actorUserId: req.auth.userId,
    actorCompanyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: data.generated
      ? `Temporary password generated for "${data.staff.fullName}".`
      : `Password is already configured for "${data.staff.fullName}".`,
    ...data,
  });
}

async function resetTemporaryPassword(req, res) {
  const data = await staffService.resetStaffTemporaryPassword({
    staffId: req.params.id,
    actorUserId: req.auth.userId,
    actorCompanyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `New temporary password generated for "${data.staff.fullName}".`,
    ...data,
  });
}

module.exports = {
  listStaff,
  getStaffDetails,
  createStaff,
  updateStaff,
  updateStaffStatus,
  ensureTemporaryPassword,
  resetTemporaryPassword,
};
