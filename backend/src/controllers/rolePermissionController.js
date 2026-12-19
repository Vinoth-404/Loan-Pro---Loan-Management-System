const rolePermissionService = require('../services/rolePermissionService');

async function getRoles(req, res) {
  const data = await rolePermissionService.getRolesOverview(req.auth?.companyId);
  res.status(200).json(data);
}

async function createCustomRole(req, res) {
  const data = await rolePermissionService.createCustomRole({
    roleName: req.body?.roleName,
    description: req.body?.description,
    grantedKeys: req.body?.grantedKeys || [],
    actorUserId: req.auth.userId,
    companyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(201).json({
    message: `Custom role "${data.role.roleName}" created successfully.`,
    ...data,
  });
}

async function updateCustomRole(req, res) {
  const data = await rolePermissionService.updateCustomRole({
    roleIdentifier: req.params.roleName,
    roleName: req.body?.roleName,
    description: req.body?.description,
    actorUserId: req.auth.userId,
    companyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Custom role "${data.role.roleName}" updated successfully.`,
    ...data,
  });
}

async function updateCustomRoleStatus(req, res) {
  const data = await rolePermissionService.updateCustomRoleStatus({
    roleIdentifier: req.params.roleName,
    isActive: req.body?.isActive,
    actorUserId: req.auth.userId,
    companyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Custom role "${data.role.roleName}" ${
      data.role.isActive ? 'activated' : 'deactivated'
    }.`,
    ...data,
  });
}

async function deleteCustomRole(req, res) {
  const data = await rolePermissionService.deleteCustomRole({
    roleIdentifier: req.params.roleName,
    actorUserId: req.auth.userId,
    companyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Custom role "${req.params.roleName}" deleted.`,
    ...data,
  });
}

async function getRolePermissions(req, res) {
  const data = await rolePermissionService.getRolePermissionMatrix(
    req.params.roleName,
    req.auth?.companyId
  );
  res.status(200).json(data);
}

async function updateRolePermissions(req, res) {
  const grantedKeys = req.body?.grantedKeys;
  const data = await rolePermissionService.updateRolePermissions({
    roleIdentifier: req.params.roleName,
    grantedKeys,
    actorUserId: req.auth.userId,
    companyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Permissions updated for ${data.role.roleName}.`,
    ...data,
  });
}

async function restoreDefaultPermissions(req, res) {
  const data = await rolePermissionService.restoreDefaultPermissions({
    roleIdentifier: req.params.roleName,
    actorUserId: req.auth.userId,
    companyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Default permissions restored for ${data.role.roleName}.`,
    ...data,
  });
}

async function listUsers(req, res) {
  const data = await rolePermissionService.listUsersForRoleAssignment(
    req.auth?.companyId
  );
  res.status(200).json(data);
}

async function assignUserRole(req, res) {
  const data = await rolePermissionService.assignUserRole({
    userId: req.params.userId,
    roleName: req.body?.roleName,
    actorUserId: req.auth.userId,
    companyId: req.auth.companyId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(200).json({
    message: `Assigned role "${data.user.role}" to ${data.user.username}.`,
    ...data,
  });
}

module.exports = {
  getRoles,
  createCustomRole,
  updateCustomRole,
  updateCustomRoleStatus,
  deleteCustomRole,
  getRolePermissions,
  updateRolePermissions,
  restoreDefaultPermissions,
  listUsers,
  assignUserRole,
};
