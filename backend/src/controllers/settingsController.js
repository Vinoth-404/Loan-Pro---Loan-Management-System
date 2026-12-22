const settingsService = require('../services/settingsService');
const {
  REFRESH_COOKIE_NAME,
  getRefreshCookieOptions,
} = require('../utils/tokens');

async function getPreferences(req, res) {
  const preferences = await settingsService.getRuntimePreferences(req.auth);
  res.status(200).json(preferences);
}

async function getSettings(req, res) {
  const settings = await settingsService.getAdminSettings(req.auth);
  res.status(200).json(settings);
}

async function updateCompanyProfile(req, res) {
  const companyProfile = await settingsService.updateCompanyProfile(
    req.body,
    req.auth,
    {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    }
  );
  res.status(200).json({
    message: 'Company profile updated successfully.',
    companyProfile,
  });
}

async function updateBusinessSettings(req, res) {
  const businessSettings = await settingsService.updateBusinessSettings(
    req.body,
    req.auth
  );
  res.status(200).json({
    message: 'Business settings saved successfully.',
    businessSettings,
  });
}

async function changePassword(req, res) {
  const result = await settingsService.changeOwnPassword({
    userId: req.auth.userId,
    currentPassword: req.body?.currentPassword,
    newPassword: req.body?.newPassword,
    confirmNewPassword: req.body?.confirmNewPassword,
    userAgent: req.headers['user-agent'],
    ipAddress: req.ip,
  });

  res.cookie(
    REFRESH_COOKIE_NAME,
    result.refreshToken,
    getRefreshCookieOptions(result.refreshCookieMaxAgeMs)
  );

  res.status(200).json({
    message: 'Password updated successfully.',
    accessToken: result.accessToken,
    expiresIn: result.expiresIn,
    user: result.user,
  });
}

async function downloadBackup(req, res) {
  const backup = await settingsService.createDatabaseBackup({
    actorUsername: req.auth?.username,
    companyId: req.auth?.companyId,
  });
  res.setHeader('Content-Type', backup.mimeType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${backup.filename}"`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(backup.buffer);
}

async function restoreBackup(req, res) {
  const result = await settingsService.restoreDatabaseBackup({
    backupInput: req.body?.backup,
    confirmRestore: req.body?.confirmRestore,
    companyId: req.auth?.companyId,
  });
  res.status(200).json({
    message: 'Database backup restored successfully.',
    ...result,
  });
}

module.exports = {
  getPreferences,
  getSettings,
  updateCompanyProfile,
  updateBusinessSettings,
  changePassword,
  downloadBackup,
  restoreBackup,
};
