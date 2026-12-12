const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');
const { bulkApprovalSchema } = require('../src/routes/parameterConfiguration.routes');
const Report = require('../src/models/Report');
const { finalizeReport } = require('../src/services/report.service');

test('bulk mapping approval requires distinct targets, explicit review and a saved revision', () => {
  const entry = { testId: 'panel', parameterId: 'output', expectedRevision: 0, reviewed: true };
  assert.equal(bulkApprovalSchema.validate({ entries: [entry] }).error, undefined);
  for (const entries of [[entry, entry], [{ ...entry, reviewed: false }], [{ ...entry, expectedRevision: -1 }]]) {
    assert.ok(bulkApprovalSchema.validate({ entries }).error);
  }
});

test('finalization rejects a stale value on a required calculated row without a snapshot', async (t) => {
  const report = new Report({
    status: 'Draft',
    items: [{ testNameSnapshot: 'Required calculated result', value: '15', resultConfig: { control: 'calculated' } }],
  });
  t.mock.method(Report, 'findOne', async () => report);
  await assert.rejects(finalizeReport('0123456789abcdef01234567', String(report._id)),
    (error) => error.code === 'INCOMPLETE_REPORT' || error.message.includes('Approved calculation is unavailable'));
  assert.equal(report.status, 'Draft');
});

test('formula, parameter configuration, and report preview routes reject unauthenticated access', async () => {
  const base = request(app);
  const id = '0123456789abcdef01234567';
  for (const [method, url] of [
    ['get', '/api/v1/formulas'],
    ['post', '/api/v1/formulas/preview'],
    ['post', '/api/v1/formulas/assignments/approve-bulk'],
    ['patch', '/api/v1/test-catalogue/tests/' + id + '/parameters/primary/result-config'],
    ['patch', '/api/v1/test-catalogue/tests/' + id + '/parameters/primary/configuration-draft'],
    ['get', '/api/v1/test-catalogue/tests/' + id + '/parameters/primary/dependency-candidates'],
    ['patch', '/api/v1/reports/' + id + '/results/calculation-inputs'],
    ['post', '/api/v1/reports/' + id + '/results/preview'],
  ]) {
    const response = await base[method](url);
    assert.equal(response.status, 401, url);
  }
});

test('Swagger publishes the clinical configuration and preview paths', async () => {
  const response = await request(app).get('/api-docs.json');
  assert.equal(response.status, 200);
  assert.ok(response.body.paths['/api/v1/formulas/{id}/restore'].post);
  assert.ok(response.body.paths['/api/v1/reports/{id}/results/preview'].post);
});
