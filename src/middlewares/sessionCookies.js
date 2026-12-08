const env = require('../config/env');
const ApiError = require('../utils/ApiError');

const secure = env.NODE_ENV === 'production' || env.SESSION_COOKIE_SECURE;
const name = secure ? '__Host-sangam-refresh' : 'sangam-refresh';
const options = { httpOnly: true, secure, sameSite: env.SESSION_COOKIE_SAME_SITE, path: '/' };

function readRefresh(req) {
  const prefix = name + '=';
  return (req.headers.cookie || '').split(';').map((item) => item.trim())
    .find((item) => item.startsWith(prefix))?.slice(prefix.length);
}

function csrf(req, res, next) {
  res.set('Cache-Control', 'no-store');
  const origin = req.get('Origin');
  if ((origin && !env.CLIENT_URL.includes(origin)) ||
      ((origin || req.path !== '/login') && req.get('X-Sangam-Session') !== '1') ||
      (!origin && req.get('Sec-Fetch-Site') === 'cross-site')) {
    return next(ApiError.forbidden('This session request was blocked.', 'CSRF_REJECTED'));
  }
  next();
}

function sendSession(res, result) {
  const { refreshToken, ...body } = result;
  res.cookie(name, refreshToken, { ...options, expires: new Date(result.expiresAt) });
  return body;
}

module.exports = { csrf, readRefresh, sendSession, clearRefresh: (res) => res.clearCookie(name, options) };
