const test = require('node:test');
const assert = require('node:assert/strict');
const { getResultFlag, selectReferenceRange, parseReferenceRange } = require('../src/utils/referenceRange');
const { resolveRange, validateRanges, evaluateRange } = require('../src/services/clinicalRange.service');

test('interval boundaries, zero, invalid values, and unit compatibility', () => {
  assert.equal(getResultFlag(0, '1–4'), 'L');
  assert.equal(getResultFlag(-2, '-2–4'), '');
  assert.equal(getResultFlag(4, '-2–4'), '');
  assert.equal(getResultFlag('4.1', '-2–4'), 'H');
  assert.equal(getResultFlag('Positive', '1–4'), '');
  assert.equal(getResultFlag('', '1–4'), '');
  assert.equal(getResultFlag('5', '<5'), 'H');
  assert.equal(getResultFlag('5', '≤5'), '');
  assert.equal(getResultFlag('5', '>5'), 'L');
  assert.equal(getResultFlag('5', '≥5'), '');
  assert.equal(getResultFlag('5', '1–4 mg/dL', true, null, 'mg/dL'), 'H');
  assert.equal(getResultFlag('5', '1–4 mg/dL', true, null, 'g/dL'), '');
  assert.equal(parseReferenceRange('1–4 (adult)'), null);
});

test('legacy demographic ranges select only matching or common sections', () => {
  const text = 'Male: 13–17; Female: 10–15; Common: 11–16';
  assert.equal(selectReferenceRange(text, 'Male'), '13–17');
  assert.equal(selectReferenceRange(text, 'Female'), '10–15');
  assert.equal(selectReferenceRange(text, 'Other'), '11–16');
  assert.equal(selectReferenceRange('Male: 13–17', 'Female'), '');
});

const range = (overrides) => ({
  id: 'common', gender: 'All', low: 10, high: 20, includeLow: true, includeHigh: true,
  unit: 'g/dL', ageUnit: 'Years', active: true, display: '10–20', ...overrides,
});
test('approved ranges prefer applicable demographic criteria and respect boundary flags', () => {
  const ranges = [
    range(),
    range({ id: 'female', gender: 'Female', low: 11, high: 19, display: '11–19' }),
    range({ id: 'young-female', gender: 'Female', minAge: 0, maxAge: 1, low: 12, includeLow: false, display: '>12 to 20' }),
  ];
  assert.equal(validateRanges(ranges, 'g/dL'), '');
  assert.equal(resolveRange(ranges, { gender: 'Male', age: 2 }, 'g/dL').id, 'common');
  assert.equal(resolveRange(ranges, { gender: 'Female', age: 2 }, 'g/dL').id, 'female');
  assert.equal(evaluateRange(ranges, { gender: 'Female', age: 6, ageUnit: 'Months' }, 'g/dL', '12').flag, 'L');
  assert.equal(evaluateRange(ranges, { gender: 'Female', age: 6, ageUnit: 'Months' }, 'g/dL', '13').flag, '');
  assert.equal(resolveRange(ranges, { gender: 'Female' }, 'mg/dL').review, true);
});

test('overlaps at the same specificity and deactivated configurations require review', () => {
  const ranges = [range({ minAge: 1, maxAge: 2 }), range({ minAge: 12, maxAge: 18, ageUnit: 'Months' })];
  assert.match(validateRanges(ranges, 'g/dL'), /Overlapping/);
  assert.equal(resolveRange(ranges, { gender: 'Male', age: 1 }, 'g/dL').review, true);
  assert.equal(resolveRange([range({ active: false })], {}, 'g/dL', '1–2').review, true);
});

test('structured gender ranges use only the applicable bounds with compatible units', () => {
  const legacy = { male: { min: 13, max: 17, unit: 'g/dL' }, female: { min: 11, max: 15, unit: 'g/dL' } };
  assert.deepEqual(resolveRange([], { gender: 'Female' }, 'g/dL', legacy).bounds,
    { low: 11, high: 15, includeLow: true, includeHigh: true });
  assert.equal(resolveRange([], { gender: 'Other' }, 'g/dL', legacy).review, true);
  assert.equal(resolveRange([], { gender: 'Male' }, 'mg/dL', legacy).review, true);
});

test('new configuration APIs reject unauthenticated and technician changes', async (t) => {
  const request = require('supertest');
  const app = require('../src/app');
  const sessions = require('../src/services/session.service');
  const testId = '0123456789abcdef01234567';
  const root = '/api/v1/test-catalogue/tests/' + testId + '/parameters/primary/reference-ranges';
  const calls = [['get', root], ['put', root], ['post', root + '/approve'], ['put', '/api/v1/abnormal-result-settings']];
  for (const [method, path] of calls) assert.equal((await request(app)[method](path)).status, 401);
  t.mock.method(sessions, 'authenticateAccess', async () => ({
    user: { _id: testId, role: 'technician', laboratoryId: testId }, session: {},
  }));
  for (const [method, path] of calls) {
    assert.equal((await request(app)[method](path).set('Authorization', 'Bearer isolated-test')).status, 403);
  }
});
