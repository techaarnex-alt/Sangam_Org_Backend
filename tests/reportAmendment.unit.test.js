const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Report = require('../src/models/Report');
const service = require('../src/services/report.service');
const { amendReportSchema } = require('../src/validators/report.validator');

test('amending a final report uses the existing revision, validation and audit flow', async t => {
  const id = () => new mongoose.Types.ObjectId();
  const laboratoryId = id();
  const actor = { _id: id(), role: 'pathologist' };
  const session = {};
  const events = [];
  const initial = new Report({
    laboratoryId, reportNumber: 'TEST-1', patientId: id(), status: 'Final', version: 4,
    patientSnapshot: { name: 'Test', age: 30, gender: 'Female' },
    items: [
      { testNameSnapshot: 'A', value: '12', remark: 'old' },
      { testNameSnapshot: 'B', value: 'negative', resultConfig: { control: 'select',
        options: [{ id: 'p', label: 'Positive', value: 'positive', isActive: true }] } },
    ],
  });
  const query = result => ({ select() { return this; }, session(s) {
    assert.equal(s, session);
    return this;
  }, lean: async () => result });
  t.mock.method(mongoose.connection, 'transaction', execute => execute(session));
  t.mock.method(Report, 'findOne', () => ({ session: () => Report.hydrate(initial.toObject()) }));
  t.mock.method(Report.prototype, 'save', async function () { await this.validate(); });
  t.mock.method(require('../src/models/Patient'), 'findOne', () => query(null));
  t.mock.method(require('../src/models/ParameterConfiguration'), 'find', () => query([]));
  t.mock.method(require('../src/models/Laboratory'), 'findById', () => query(null));
  t.mock.method(require('../src/models/AuditEvent'), 'create', ([event], options) => {
    assert.equal(options.session, session);
    events.push(event.action);
  });
  const payload = {
    expectedVersion: 4, reason: 'Correct transcription', reportedOn: '14/12/2026',
    sampleType: 'Serum', collectedOn: '13/12/2026', interpretation: 'Updated',
    items: [
      { reportItemId: String(initial.items[0]._id), value: '15', remark: 'new' },
      { reportItemId: String(initial.items[1]._id), optionIds: ['p'] },
    ],
  };
  assert.ifError(amendReportSchema.validate(payload).error);
  assert.ok(amendReportSchema.validate({ ...payload, reason: '' }).error);
  const amend = changes => service.amendReport(laboratoryId, initial._id, { ...payload, ...changes }, actor);
  const saved = await amend({});
  assert.deepEqual(events, ['REOPEN', 'FINALIZE']);
  assert.equal(saved.status, 'Final');
  assert.equal(saved.version, 6);
  assert.equal(saved.finalizedRevisions[0].items[0].value, '12');
  assert.equal(saved.items[0].value, '15');
  assert.equal(saved.items[0].remark, 'new');
  assert.equal(saved.items[1].value, 'positive');
  assert.equal(saved.interpretation, payload.interpretation);
  assert.equal(saved.collectedOn, payload.collectedOn);
  assert.equal(saved.sampleType, 'Serum');
  await assert.rejects(amend({ expectedVersion: 3 }), /Report changed/);
  await assert.rejects(amend({ items: [{ ...payload.items[0], value: '' }] }), /Missing required results/);
  const partial = await amend({ allowPartial: true, items: [
    { ...payload.items[0], value: '0' },
    { ...payload.items[1], optionIds: [] },
  ] });
  assert.equal(partial.isPartial, true);
  assert.deepEqual([...partial.finalResultIds], [payload.items[0].reportItemId]);
  assert.equal(partial.items.length, 2);
  assert.equal(partial.items[1].value, '');
  await assert.rejects(amend({ allowPartial: true, items: [
    { ...payload.items[0], value: '' },
    { ...payload.items[1], optionIds: [] },
  ] }), /at least one result/);
  initial.set(partial.toObject());
  const complete = await amend({ expectedVersion: partial.version });
  assert.equal(complete.isPartial, false);
  assert.equal(complete.finalResultIds.length, 2);
  assert.equal(complete.finalizedRevisions.at(-1).finalResultIds.length, 1);
  await assert.rejects(service.amendReport(laboratoryId, initial._id, payload, { role: 'technician' }), /Only an Administrator/);

  const bun = require('../src/constants/formulaDrafts').find(entry => entry.key === 'bun');
  initial.items.push(
    { bookedServiceId: 'kft', parameterDefId: 'urea', testNameSnapshot: 'Blood Urea', unitSnapshot: 'mg/dL' },
    { bookedServiceId: 'kft', parameterDefId: 'bun', testNameSnapshot: 'BUN', unitSnapshot: 'mg/dL',
      formulaSnapshot: {
        definition: { ...bun, expression: 'serumUrea * 0.467',
          dependencies: [{ variable: 'serumUrea', requiredUnit: 'mg/dL' }] },
        bindings: [{ variable: 'serumUrea', parameterId: 'urea' }],
      } },
  );
  const revise = changes => amend({ expectedVersion: initial.version, allowPartial: true, ...changes });
  await assert.rejects(revise({ allowPartial: false }), /Missing serumUrea/);
  const pending = await revise({});
  assert.equal(pending.isPartial, true);
  assert.equal(pending.items.length, 4);
  assert.equal(pending.finalResultIds.length, 2);
  assert.equal(pending.items[3].value, '');
  const withUrea = { items: [...payload.items, { reportItemId: String(initial.items[2]._id), value: '40' }] };
  const calculated = await revise(withUrea);
  assert.equal(calculated.items[3].value, '18.68');
  assert.equal(calculated.isPartial, false);
  initial.items[2].unitSnapshot = 'g/dL';
  await assert.rejects(revise(withUrea), /Calculation details/);
  initial.items[2].parameterDefId = 'unlinked';
  await assert.rejects(revise({}), /Matching booked parameter not found/);
});
