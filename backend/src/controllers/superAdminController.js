const accountDeletionRequestService = require('../services/accountDeletionRequestService');
const superAdminAuthService = require('../services/superAdminAuthService');
const superAdminService = require('../services/superAdminService');
const {
  SA_REFRESH_COOKIE_NAME,
  getSuperAdminRefreshCookieOptions,
  parseCookies,
} = require('../utils/tokens');

async function login(req, res) {
  const result = await superAdminAuthService.loginSuperAdmin({
    identifier: req.body?.identifier ?? req.body?.username,
    password: req.body?.password,
    rememberMe: Boolean(req.body?.rememberMe),
    userAgent: req.headers['user-agent'],
    ipAddress: req.ip,
  });

  res.cookie(
    SA_REFRESH_COOKIE_NAME,
    result.refreshToken,
    getSuperAdminRefreshCookieOptions(result.refreshCookieMaxAgeMs)
  );

  res.status(200).json({
    message: 'Super Admin login successful.',
    accessToken: result.accessToken,
    expiresIn: result.expiresIn,
    user: result.user,
  });
}

async function refresh(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefreshToken = cookies[SA_REFRESH_COOKIE_NAME];

  let result;
  try {
    result = await superAdminAuthService.refreshSuperAdminSession({
      rawRefreshToken,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
  } catch (error) {
    if (error.statusCode === 401 || error.statusCode === 403) {
      res.clearCookie(SA_REFRESH_COOKIE_NAME, getSuperAdminRefreshCookieOptions());
    }
    throw error;
  }

  res.cookie(
    SA_REFRESH_COOKIE_NAME,
    result.refreshToken,
    getSuperAdminRefreshCookieOptions(result.refreshCookieMaxAgeMs)
  );

  res.status(200).json({
    accessToken: result.accessToken,
    expiresIn: result.expiresIn,
    user: result.user,
  });
}

async function logout(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefreshToken = cookies[SA_REFRESH_COOKIE_NAME];

  await superAdminAuthService.logoutSuperAdminSession(rawRefreshToken);

  res.clearCookie(SA_REFRESH_COOKIE_NAME, getSuperAdminRefreshCookieOptions());
  res.status(200).json({ message: 'Super Admin logged out successfully.' });
}

async function me(req, res) {
  const user = await superAdminAuthService.getCurrentSuperAdmin(
    req.superAdmin.id
  );
  res.status(200).json({ user });
}

async function getDashboard(_req, res) {
  const data = await superAdminService.getDashboard();
  res.status(200).json(data);
}

async function listCompanies(req, res) {
  const data = await superAdminService.listCompanies(req.query);
  res.status(200).json(data);
}

async function getCompanyDetail(req, res) {
  const data = await superAdminService.getCompanyDetail(req.params.id);
  res.status(200).json(data);
}

async function updateCompanyStatus(req, res) {
  const data = await superAdminService.updateCompanyStatus({
    companyId: req.params.id,
    status: req.body?.status,
    reason: req.body?.reason,
    superAdmin: req.superAdmin,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: `Company "${data.company.companyName}" is now ${data.company.status}.`,
    ...data,
  });
}

async function getSettingsProfile(req, res) {
  const data = await superAdminService.getProfile(req.superAdmin.id);
  res.status(200).json(data);
}

async function updateSettingsProfile(req, res) {
  const data = await superAdminService.updateProfile({
    superAdminId: req.superAdmin.id,
    payload: req.body,
  });
  res.status(200).json(data);
}

async function changeSettingsPassword(req, res) {
  const data = await superAdminService.changePassword({
    superAdminId: req.superAdmin.id,
    currentPassword: req.body?.currentPassword,
    newPassword: req.body?.newPassword,
    confirmNewPassword: req.body?.confirmNewPassword,
  });

  res.clearCookie(SA_REFRESH_COOKIE_NAME, getSuperAdminRefreshCookieOptions());
  res.status(200).json(data);
}

async function listDeletionRequests(req, res) {
  const data =
    await accountDeletionRequestService.listDeletionRequestsForSuperAdmin(
      req.query
    );
  res.status(200).json(data);
}

async function getDeletionRequestDetail(req, res) {
  const data =
    await accountDeletionRequestService.getDeletionRequestDetailForSuperAdmin(
      req.params.id
    );
  res.status(200).json(data);
}

async function approveDeletionRequest(req, res) {
  const data = await accountDeletionRequestService.approveDeletionRequest({
    requestId: req.params.id,
    payload: req.body,
    superAdmin: req.superAdmin,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(data);
}

async function rejectDeletionRequest(req, res) {
  const data = await accountDeletionRequestService.rejectDeletionRequest({
    requestId: req.params.id,
    payload: req.body,
    superAdmin: req.superAdmin,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(data);
}

module.exports = {
  login,
  refresh,
  logout,
  me,
  getSettingsProfile,
  updateSettingsProfile,
  changeSettingsPassword,
  listDeletionRequests,
  getDeletionRequestDetail,
  approveDeletionRequest,
  rejectDeletionRequest,
  getDashboard,
  listCompanies,
  getCompanyDetail,
  updateCompanyStatus,
};
