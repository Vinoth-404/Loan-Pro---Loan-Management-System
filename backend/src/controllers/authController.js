const authService = require('../services/authService');
const customerService = require('../services/customerService');
const {
  REFRESH_COOKIE_NAME,
  getRefreshCookieOptions,
  parseCookies,
} = require('../utils/tokens');

async function getRegistrationConfig(req, res) {
  const config = customerService.getRegistrationConfig();
  res.json(config);
}

async function registerCustomer(req, res) {
  const data = await customerService.registerPublicCustomer({
    fullName: req.body?.fullName,
    username: req.body?.username,
    mobile: req.body?.mobile,
    password: req.body?.password,
    otp: req.body?.otp,
    otpVerified: Boolean(req.body?.otpVerified),
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });

  res.status(201).json({
    message:
      'Customer account created successfully. You can now sign in with your username or mobile number.',
    customer: data.customer,
  });
}

async function login(req, res) {
  const identifier = req.body?.identifier ?? req.body?.username;
  const password = req.body?.password;
  const rememberMe = Boolean(req.body?.rememberMe);

  const result = await authService.loginUser({
    identifier,
    password,
    rememberMe,
    userAgent: req.headers['user-agent'],
    ipAddress: req.ip,
  });

  res.cookie(
    REFRESH_COOKIE_NAME,
    result.refreshToken,
    getRefreshCookieOptions(result.refreshCookieMaxAgeMs)
  );

  res.status(200).json({
    message: 'Login successful.',
    accessToken: result.accessToken,
    expiresIn: result.expiresIn,
    user: result.user,
  });
}

async function refresh(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefreshToken = cookies[REFRESH_COOKIE_NAME];

  let result;
  try {
    result = await authService.refreshSession({
      rawRefreshToken,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
  } catch (error) {
    if (error.statusCode === 401 || error.statusCode === 403) {
      res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
    }
    throw error;
  }

  res.cookie(
    REFRESH_COOKIE_NAME,
    result.refreshToken,
    getRefreshCookieOptions(result.refreshCookieMaxAgeMs)
  );

  res.status(200).json({
    accessToken: result.accessToken,
    expiresIn: result.expiresIn,
    user: result.user,
  });
}

async function logout(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefreshToken = cookies[REFRESH_COOKIE_NAME];

  await authService.logoutSession(rawRefreshToken);

  res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
  res.status(200).json({ message: 'Logged out successfully.' });
}

async function me(req, res) {
  const user = await authService.getCurrentUser(req.auth.userId);
  res.status(200).json({ user });
}

module.exports = {
  getRegistrationConfig,
  registerCustomer,
  login,
  refresh,
  logout,
  me,
};
