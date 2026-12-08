const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const sessions = require('../services/session.service');
const reserveWrite = require('./idempotency');

async function identity(req) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
  const { user, session } = await sessions.authenticateAccess(token);
  req.user = user;
  req.laboratoryId = user.laboratoryId;
  req.authSession = session;
}

const authenticate = async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    await identity(req);
    if (!req.writeReservationChecked) {
      await reserveWrite(req);
      req.writeReservationChecked = true;
    }
    next();
  } catch (error) {
    next(error);
  }
};

const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('User not authenticated'));
    }

    if (allowedRoles.length && !allowedRoles.includes(req.user.role)) {
      return next(
        ApiError.forbidden(
          `User with role '${req.user.role}' is not authorized to access this resource`,
          ERROR_CODES.FORBIDDEN
        )
      );
    }

    next();
  };
};

const optionalAuth = async (req, res, next) => {
  try { await identity(req); } catch { /* Logout can also authenticate the refresh cookie. */ }
  next();
};

module.exports = { authenticate, authorize, optionalAuth };
