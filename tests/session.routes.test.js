process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.SESSION_COOKIE_SAME_SITE = 'lax';
process.env.SESSION_COOKIE_SECURE = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../src/app');
const env = require('../src/config/env');
const Session = require('../src/models/AuthSession');
const User = require('../src/models/User');
const Laboratory = require('../src/models/Laboratory');
const WriteReservation = require('../src/models/WriteReservation');
const { authenticate, authorize } = require('../src/middlewares/auth');
const handleError = require('../src/middlewares/errorHandler');

const lab = { _id: new mongoose.Types.ObjectId(), isActive: true, sessionPolicy: { refreshDays: 2, idleMinutes: 15 } };
const user = { _id: new mongoose.Types.ObjectId(), laboratoryId: lab, role: 'administrator', isActive: true,
  username: 'fixture', save: async () => {}, comparePassword: async (password) => password === 'fixture password' };
const sessions = new Map();
const writes = new Set();
let operations = 0;
const query = (getValue) => ({
  select() { return this; },
  populate() { return this; },
  lean() { return Promise.resolve(getValue()); },
  then(resolve, reject) { return Promise.resolve(getValue()).then(resolve, reject); },
});
function matches(record, filter) {
  return record && Object.entries(filter).every(([key, value]) => {
    if (value && '$gt' in Object(value)) return record[key] > value.$gt;
    return String(record[key]) === String(value);
  });
}
function update(record, operation) {
  Object.assign(record, operation.$set);
  for (const [key, value] of Object.entries(operation.$max || {})) if (record[key] < value) record[key] = value;
  return record;
}
Session.prototype.save = async function () {
  sessions.set(String(this._id), this.toObject());
  return this;
};
Session.findById = (id) => query(() => sessions.get(String(id)));
Session.findOneAndUpdate = (filter, operation) => query(() => {
  const record = sessions.get(String(filter._id));
  return matches(record, filter) ? update(record, operation) : null;
});
Session.updateOne = async (filter, operation) => {
  const record = sessions.get(String(filter._id));
  if (matches(record, filter)) update(record, operation);
};
User.findOne = () => query(() => user);
User.findById = () => query(() => user);
Laboratory.findById = () => query(() => lab);
WriteReservation.create = async ({ _id }) => {
  if (writes.has(_id)) throw Object.assign(new Error('duplicate'), { code: 11000 });
  writes.add(_id);
};
require('../src/models/AuditEvent').create = async () => {};

const fixture = express();
fixture.post('/protected-write', authenticate, authorize('administrator'), (_, res) => {
  operations++;
  res.status(201).end();
});
fixture.use(handleError);

const base = '/api/v1/auth';
const origin = 'http://localhost:5173';
const csrf = (req) => req.set('Origin', origin).set('X-Sangam-Session', '1');
const cookie = (response) => response.headers['set-cookie'][0].split(';')[0];
const auth = (req, token) => req.set('Authorization', 'Bearer ' + token);
const refresh = (value) => csrf(request(app).post(base + '/refresh')).set('Cookie', value);
async function login() {
  const res = await csrf(request(app).post(base + '/login')).send({ username: 'fixture', password: 'fixture password' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res;
}
const expectCode = (res, status, code) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
};
const payload = (res) => res.body.data;
const record = (res) => sessions.get(payload(res).sessionId);

test('login issues a 15-minute JWT, enforces lab policy and revokes on logout', async () => {
  const loginRes = await login();
  const signed = jwt.decode(payload(loginRes).token);
  assert.equal(signed.exp - signed.iat, 900);
  assert.match(loginRes.headers['set-cookie'][0], /^__Host-sangam-refresh=.+; HttpOnly; Secure; SameSite=Lax/i);
  assert.equal(payload(loginRes).refreshToken, undefined);
  assert.equal(record(loginRes).refreshHash.length, 64);
  assert.ok(+record(loginRes).expiresAt - Date.now() <= 2 * 86400000);
  assert.equal((await auth(request(app).get('/api/v1/me'), payload(loginRes).token)).status, 200);
  assert.equal((await csrf(request(app).post(base + '/logout')).set('Cookie', cookie(loginRes))).status, 200);
  expectCode(await auth(request(app).get('/api/v1/me'), payload(loginRes).token), 401, 'SESSION_REVOKED');
  expectCode(await refresh(cookie(loginRes)), 401, 'SESSION_REVOKED');
});

test('expired access refreshes without moving idle or absolute deadline; reuse revokes the whole session', async () => {
  const loginRes = await login();
  const old = payload(loginRes);
  const claims = jwt.decode(old.token);
  const expired = jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 1 }, env.JWT_SECRET);
  expectCode(await auth(request(app).get('/api/v1/me'), expired), 401, 'ACCESS_TOKEN_EXPIRED');
  const rotated = await refresh(cookie(loginRes));
  assert.equal(rotated.status, 200);
  assert.notEqual(cookie(rotated), cookie(loginRes));
  assert.equal(payload(rotated).idleUntil, old.idleUntil);
  assert.equal(payload(rotated).expiresAt, old.expiresAt);
  expectCode(await refresh(cookie(loginRes)), 401, 'SESSION_REVOKED');
  expectCode(await refresh(cookie(rotated)), 401, 'SESSION_REVOKED');
});

test('activity alone extends inactivity; idle, absolute expiration and deactivation are enforced', async () => {
  const loginRes = await login();
  const session = record(loginRes);
  const token = payload(loginRes).token;
  session.idleUntil = new Date(Date.now() + 60000);
  const before = +session.idleUntil;
  assert.equal((await auth(request(app).get('/api/v1/me'), token)).status, 200);
  assert.equal(+session.idleUntil, before);
  assert.equal((await auth(csrf(request(app).post(base + '/activity')), token)).status, 200);
  assert.ok(+session.idleUntil > before);
  session.idleUntil = new Date(Date.now() - 1000);
  expectCode(await refresh(cookie(loginRes)), 401, 'SESSION_INACTIVE');
  session.expiresAt = new Date(Date.now() - 1000);
  expectCode(await refresh(cookie(loginRes)), 401, 'REFRESH_TOKEN_EXPIRED');
  const fresh = await login();
  user.isActive = false;
  try { expectCode(await refresh(cookie(fresh)), 401, 'SESSION_REVOKED'); }
  finally { user.isActive = true; }
});

test('invalid refresh proof cannot revoke another session; concurrent reuse revokes the rotated credential', async () => {
  const loginRes = await login();
  const initial = cookie(loginRes);
  const forged = initial.slice(0, -1) + (initial.endsWith('0') ? '1' : '0');
  expectCode(await refresh(forged), 401, 'INVALID_REFRESH_TOKEN');
  assert.equal(record(loginRes).revokedAt, null);
  const attempts = await Promise.all([refresh(initial), refresh(initial)]);
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 401]);
  expectCode(await refresh(cookie(attempts.find(({ status }) => status === 200))), 401, 'SESSION_REVOKED');
});

test('CSRF and CORS restrictions reject untrusted origins; access errors remain distinct', async () => {
  const response = await request(app).post(base + '/refresh').set('Origin', 'https://other.example').set('X-Sangam-Session', '1');
  expectCode(response, 403, 'CSRF_REJECTED');
  assert.equal(response.headers['access-control-allow-origin'], undefined);
  expectCode(await request(app).post(base + '/refresh').set('Origin', origin), 403, 'CSRF_REJECTED');
  expectCode(await auth(request(app).get('/api/v1/me'), 'invalid'), 401, 'INVALID_ACCESS_TOKEN');
  const allowed = await request(app).options(base + '/refresh').set('Origin', origin).set('Access-Control-Request-Method', 'POST');
  assert.equal(allowed.headers['access-control-allow-origin'], origin);
});

test('protected writes reserve idempotency once and check roles', async () => {
  const loginRes = await login();
  const token = payload(loginRes).token;
  const key = 'fixture-write-12345';
  const submit = () => auth(request(fixture).post('/protected-write'), token).set('Idempotency-Key', key);
  const results = await Promise.all([submit(), submit()]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  assert.equal(operations, 1);
  user.role = 'billing';
  try {
    const billing = await login();
    expectCode(await auth(request(fixture).post('/protected-write'), payload(billing).token), 403, 'FORBIDDEN');
    expectCode(await auth(request(app).get('/api/v1/me'), token), 401, 'SESSION_REVOKED');
  } finally { user.role = 'administrator'; }
});
