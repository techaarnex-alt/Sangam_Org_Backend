const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');
const sessions = require('../src/services/session.service');
const catalogue = require('../src/services/testCatalogue.service');
const { validateBrandingAsset } = require('../src/utils/laboratoryBranding');
const { updateResultsSchema, finalizeReportSchema } = require('../src/validators/report.validator');

const lab = '0123456789abcdef01234567';
const layout = { top: 52, side: 12, x: 0, y: 0, rows: 7, fontSize: 14, rowPadding: 3.3,
  nameWidth: 30, showInterpretation: true, showSignature: true };

test('report design is restricted and validates independent letterhead modes and test presets', async (t) => {
  let role = 'technician';
  t.mock.method(sessions, 'authenticateAccess', async () => ({ user: { _id: lab, laboratoryId: lab, role }, session: {} }));
  t.mock.method(catalogue, 'getTestById', async () => ({}));
  const Laboratory = require('../src/models/Laboratory');
  t.mock.method(Laboratory, 'findById', () => ({ select: () => ({ session: () => ({ lean: async () => ({ letterheadAssetUrl: '/report.jpeg' }) }) }) }));
  const preview = (body) => request(app).post('/api/v1/report-design/preview').set('Authorization', 'Bearer isolated-test').send(body);
  assert.equal((await preview({})).status, 403);
  role = 'pathologist';
  const good = { settings: { modes: { with: layout, without: { ...layout, x: 4, showInterpretation: false } } } };
  const response = await preview(good);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.modes.with.x, 0);
  assert.equal(response.body.data.modes.without.x, 4);
  const expanded = await preview({
    settings: { modes: { with: { ...layout, rows: 20, y: 1.5 }, without: layout } },
  });
  assert.equal(expanded.status, 200);
  assert.equal(expanded.body.data.modes.with.rows, 20);
  assert.equal(expanded.body.data.modes.with.y, 1.5);
  assert.equal((await preview({
    settings: { modes: { with: { ...layout, rows: 21 }, without: layout } },
  })).status, 400);
  const preset = await preview({ testId: 'fixture-test', settings: { startNewPage: true, rows: 4, interpretations: ['Review with clinical findings.'] } });
  assert.equal(preset.status, 200);
  assert.deepEqual(preset.body.data.interpretations, ['Review with clinical findings.']);
  assert.equal((await preview({ settings: { modes: { ...good.settings.modes, without: { ...layout, x: 99 } } } })).status, 400);
});

test('draft and final APIs validate patient interpretation and branding accepts only supported images', () => {
  for (const schema of [updateResultsSchema, finalizeReportSchema]) {
    assert.equal(schema.validate({ items: [], interpretation: 'Patient-specific note' }).error, undefined);
    assert.ok(schema.validate({ items: [], interpretation: 'x'.repeat(4001) }).error);
  }
  assert.doesNotThrow(() => validateBrandingAsset('letterheadAssetUrl', '/report.jpeg'));
  assert.throws(() => validateBrandingAsset('letterheadAssetUrl', 'https://example.com/file.jpeg'));
  assert.throws(() => validateBrandingAsset('signatureAssetUrl', 'data:image/png;base64,dGVzdA=='));
});

test('draft, approval, restore, and stale revision behavior use the authenticated design API', async (t) => {
  const mongoose = require('mongoose');
  const Config = require('../src/models/ParameterConfiguration');
  const AuditEvent = require('../src/models/AuditEvent');
  let stored;
  t.mock.method(sessions, 'authenticateAccess', async () => ({
    user: { _id: lab, laboratoryId: lab, role: 'pathologist' }, session: {},
  }));
  t.mock.method(mongoose.connection, 'transaction', async (callback) => callback({}));
  t.mock.method(Config, 'findOne', () => ({ session: async () => stored, lean: async () => stored?.toObject() }));
  t.mock.method(Config.prototype, 'save', async function () {
    this.__v = (this.__v ?? -1) + 1;
    stored = this;
    return this;
  });
  t.mock.method(AuditEvent, 'create', async () => []);
  const call = (method, path, body) => request(app)[method]('/api/v1/report-design' + path)
    .set('Authorization', 'Bearer fixture').send(body);
  const configuration = { modes: { with: layout, without: { ...layout, x: 3 } } };
  const draft = await call('put', '/draft', { revision: -1, enabled: true, reason: 'Fixture draft', settings: configuration });
  assert.equal(draft.status, 200);
  assert.equal(draft.body.data.approved, undefined);
  const approved = await call('post', '/approve', { revision: draft.body.data.revision, reason: 'Fixture approval' });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.approved.version, 1);
  assert.equal(approved.body.data.approved.settings.modes.without.x, 3);
  const stale = await call('put', '/draft', { revision: -1, enabled: true, reason: 'Stale copy', settings: configuration });
  assert.equal(stale.status, 409);
  const restored = await call('post', '/restore', { revision: approved.body.data.revision, version: 1, reason: 'Fixture restore' });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.data.approved.version, 2);
  assert.equal(restored.body.data.history.length, 2);
});

test('final report current layout is read-only, tenant-scoped, and uses approved design', async (t) => {
  const Report = require('../src/models/Report');
  const Config = require('../src/models/ParameterConfiguration');
  const Laboratory = require('../src/models/Laboratory');
  const reportId = '0123456789abcdef01234569';
  const savedLayout = { version: 1 };
  let query;
  const report = { items: [{ bookableTestId: 'fixture-test' }], reportDesignSnapshot: savedLayout };
  t.mock.method(sessions, 'authenticateAccess', async () => ({
    user: { _id: lab, laboratoryId: lab, role: 'technician' }, session: {},
  }));
  t.mock.method(Report, 'findOne', (filter) => {
    query = filter;
    return { select: () => ({ lean: async () => report }) };
  });
  t.mock.method(Config, 'find', (filter) => {
    assert.equal(filter.laboratoryId, lab);
    assert.equal(filter['approved.enabled'], true);
    return { select: () => ({ session: () => ({ lean: async () => [
      { testId: '__laboratory__', approved: { version: 2, settings: { modes: { with: layout } } } },
    ] }) }) };
  });
  t.mock.method(Laboratory, 'findById', () => ({ select: () => ({ session: () => ({ lean: async () => ({}) }) }) }));
  const response = await request(app).get('/api/v1/reports/' + reportId + '/current-layout')
    .set('Authorization', 'Bearer fixture');
  assert.equal(response.status, 200);
  assert.equal(response.body.data.version, 2);
  assert.deepEqual(query, { _id: reportId, laboratoryId: lab });
  assert.deepEqual(report.reportDesignSnapshot, { version: 1 });
});
