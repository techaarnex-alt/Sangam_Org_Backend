const catchAsync = require('../utils/catchAsync');
const { sendSuccess } = require('../utils/response');
const authService = require('../services/auth.service');
const sessions = require('../services/session.service');
const { readRefresh, clearRefresh, sendSession } = require('../middlewares/sessionCookies');

const login = catchAsync(async (req, res) => {
  const { username, email, password } = req.body;
  const identifier = username || email;
  const result = await authService.login(identifier, password, req);
  await sessions.revoke(readRefresh(req));
  return sendSuccess(res, 200, 'Login successful', sendSession(res, result));
});

const refresh = catchAsync(async (req, res) => {
  try {
    const result = await sessions.rotate(readRefresh(req));
    return sendSuccess(res, 200, 'Session refreshed', sendSession(res, result));
  } catch (error) {
    if (error.statusCode === 401) clearRefresh(res);
    throw error;
  }
});

const activity = catchAsync(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return sendSuccess(res, 200, 'Activity recorded', await sessions.touch(req.authSession));
});

const getMe = catchAsync(async (req, res) => {
  const result = await authService.getMe(req.user._id);
  return sendSuccess(res, 200, 'User profile retrieved successfully', result);
});

const updateProfile = catchAsync(async (req, res) => {
  const result = await authService.updateProfile(req.user._id, req.body, req);
  return sendSuccess(res, 200, 'User profile updated successfully', result);
});

const forgetPassword = catchAsync(async (req, res) => {
  const { email, username } = req.body;
  const result = await authService.forgetPassword({ email, username }, req);
  return sendSuccess(res, 200, 'Password reset OTP generated and sent successfully', result);
});

const resetPassword = catchAsync(async (req, res) => {
  const authHeader = req.headers.authorization;
  const { oldPassword, newPassword, confirmPassword, email, username, otp } = req.body;

  // If admin is already logged in (token present or oldPassword provided without OTP)
  if (oldPassword || (authHeader && authHeader.startsWith('Bearer ') && !otp)) {
    const result = await authService.resetPasswordLoggedIn({
      authHeader,
      oldPassword,
      newPassword,
      confirmPassword,
      reqUser: req.user,
    }, req);
    return sendSuccess(res, 200, 'Password has been reset successfully.', result);
  }

  // Otherwise, fallback to OTP-based reset (forget password flow)
  const result = await authService.resetPassword({ email, username, otp, newPassword }, req);
  return sendSuccess(res, 200, 'Password has been reset successfully. You can now login with your new password.', result);
});

const logout = catchAsync(async (req, res) => {
  await sessions.revoke(readRefresh(req));
  await sessions.revokeSession(req.authSession?._id);
  clearRefresh(res);
  const result = await authService.logout(req.user, req);
  return sendSuccess(res, 200, 'Logged out successfully', result);
});

module.exports = {
  login,
  logout,
  refresh,
  activity,
  getMe,
  updateProfile,
  forgetPassword,
  resetPassword,
};
