const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const Session = require('../models/AuthSession');
const User = require('../models/User');
const { ALL_ROLES } = require('../constants/roles');

const issuer = 'sangam-pathology';
const audience = 'sangam-workspace';
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const signRefresh = (value) => crypto.createHmac('sha256', env.JWT_SECRET)
  .update('sangam-refresh:' + value).digest('hex');
const revoked = () => ApiError.unauthorized('This session has been revoked.', 'SESSION_REVOKED');
const inactive = () => ApiError.unauthorized('This session expired due to inactivity.', 'SESSION_INACTIVE');
const expired = () => ApiError.unauthorized('This session has expired.', 'REFRESH_TOKEN_EXPIRED');
const invalid = () => ApiError.unauthorized('A valid access token is required.', 'INVALID_ACCESS_TOKEN');
const refreshInvalid = () => ApiError.unauthorized('No valid refresh session is available.', 'INVALID_REFRESH_TOKEN');

function makeRefresh(id) {
  const value = String(id) + '.' + crypto.randomBytes(32).toString('hex');
  return value + '.' + signRefresh(value);
}

function inspectRefresh(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{24}\.[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token)) throw refreshInvalid();
  const split = token.lastIndexOf('.');
  const expected = signRefresh(token.slice(0, split));
  if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(token.slice(split + 1), 'hex'))) throw refreshInvalid();
  return { id: token.slice(0, 24), hash: digest(token) };
}

function validateSession(session, now = new Date()) {
  if (!session) throw expired();
  if (session.revokedAt) throw revoked();
  if (+session.expiresAt <= +now) throw expired();
  if (+session.idleUntil <= +now) throw inactive();
}

function validateUser(user, session) {
  const lab = user?.laboratoryId?._id || user?.laboratoryId;
  if (!user?.isActive || user.laboratoryId?.isActive === false || !lab || !ALL_ROLES.includes(user.role) ||
      (session && (String(lab) !== String(session.laboratoryId) || user.role !== session.role ||
        Number(user.passwordChangedAt || 0) !== Number(session.passwordChangedAt || 0)))) {
    throw revoked();
  }
}

function response(user, session, refreshToken) {
  const token = jwt.sign({ id: String(user._id), sid: String(session._id), kind: 'access' }, env.JWT_SECRET, {
    algorithm: 'HS256', issuer, audience, expiresIn: '15m',
  });
  return {
    token,
    refreshToken,
    expiresAt: session.expiresAt,
    idleUntil: session.idleUntil,
    sessionId: String(session._id),
    user: { id: user._id, name: user.name, username: user.username, email: user.email, role: user.role, laboratory: user.laboratoryId },
  };
}

async function start(user) {
  validateUser(user);
  const policy = user.laboratoryId?.sessionPolicy || {};
  const refreshDays = Math.min(env.SESSION_REFRESH_DAYS, policy.refreshDays || env.SESSION_REFRESH_DAYS);
  const idleMinutes = Math.min(env.SESSION_IDLE_MINUTES, policy.idleMinutes || env.SESSION_IDLE_MINUTES);
  const now = Date.now();
  const session = new Session({
    userId: user._id, laboratoryId: user.laboratoryId._id || user.laboratoryId, role: user.role,
    passwordChangedAt: user.passwordChangedAt,
    expiresAt: new Date(now + refreshDays * 86400000),
    idleUntil: new Date(now + Math.min(refreshDays * 86400000, idleMinutes * 60000)),
  });
  const refresh = makeRefresh(session._id);
  session.refreshHash = digest(refresh);
  await session.save();
  return response(user, session, refresh);
}

async function rotate(token) {
  const { id, hash } = inspectRefresh(token);
  const session = await Session.findById(id).lean();
  validateSession(session);
  if (session.refreshHash !== hash) {
    await Session.updateOne({ _id: id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    throw revoked();
  }

  const user = await User.findById(session.userId).populate('laboratoryId').lean();
  try { validateUser(user, session); } catch (error) {
    await Session.updateOne({ _id: id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    throw error;
  }

  const nextToken = makeRefresh(id);
  const now = new Date();
  const updated = await Session.findOneAndUpdate({
    _id: id, refreshHash: hash, revokedAt: null, expiresAt: { $gt: now }, idleUntil: { $gt: now },
  }, { $set: { refreshHash: digest(nextToken) } }, { returnDocument: 'after' }).lean();
  if (!updated) {
    const latest = await Session.findById(id).lean();
    validateSession(latest);
    await Session.updateOne({ _id: id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    throw revoked();
  }
  return response(user, updated, nextToken);
}

async function authenticateAccess(token) {
  let decoded;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer, audience });
  } catch (error) {
    if (error.name === 'TokenExpiredError') throw ApiError.unauthorized('Access token expired.', 'ACCESS_TOKEN_EXPIRED');
    throw invalid();
  }
  if (decoded.kind !== 'access' || !/^[a-f0-9]{24}$/.test(decoded.sid || '') || !/^[a-f0-9]{24}$/.test(decoded.id || '')) throw invalid();
  const session = await Session.findById(decoded.sid).lean();
  validateSession(session);
  if (String(session.userId) !== decoded.id) throw invalid();
  const user = await User.findById(session.userId);
  try { validateUser(user, session); } catch (error) {
    await revokeSession(session._id);
    throw error;
  }
  return { user, session };
}

async function touch(session) {
  const lab = await require('../models/Laboratory').findById(session.laboratoryId).select('sessionPolicy').lean();
  if (!lab) throw revoked();
  const minutes = Math.min(env.SESSION_IDLE_MINUTES, lab.sessionPolicy?.idleMinutes || env.SESSION_IDLE_MINUTES);
  const now = new Date();
  const idleUntil = new Date(Math.min(+session.expiresAt, +now + minutes * 60000));
  const updated = await Session.findOneAndUpdate({
    _id: session._id, revokedAt: null, expiresAt: { $gt: now }, idleUntil: { $gt: now },
  }, { $max: { idleUntil } }, { returnDocument: 'after' }).lean();
  if (!updated) {
    validateSession(await Session.findById(session._id).lean());
    throw revoked();
  }
  return { idleUntil: updated.idleUntil, expiresAt: updated.expiresAt };
}

async function revoke(token) {
  let credentials;
  try { credentials = inspectRefresh(token); } catch { return; }
  await Session.updateOne({ _id: credentials.id, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

const revokeSession = (id) => id && Session.updateOne({ _id: id, revokedAt: null }, { $set: { revokedAt: new Date() } });

const revokeUser = (userId) => Session.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });

module.exports = { start, rotate, authenticateAccess, touch, revoke, revokeSession, revokeUser };
