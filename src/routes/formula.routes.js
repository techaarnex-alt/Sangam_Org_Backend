const router = require('express').Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const Formula = require('../models/Formula');
const Configuration = require('../models/ParameterConfiguration');
const AuditEvent = require('../models/AuditEvent');
const Report = require('../models/Report');
const TestGroup = require('../models/TestGroup');
const { parameterId } = require('../services/catalogueParameters.service');
const { authenticate, authorize } = require('../middlewares/auth');
const validate = require('../middlewares/validate');
const { ROLES } = require('../constants/roles');
const { sendSuccess } = require('../utils/response');
const ApiError = require('../utils/ApiError');
const catchAsync = require('../utils/catchAsync');
const { logAuditEvent } = require('../services/audit.service');
const { calculate, validateDefinition } = require('../services/formula.service');
const { adaptFormula } = require('../services/labSeed.service');
const { FormulaError } = require('../utils/formulaExpression');
const { id, definition, values, version } = require('../validators/formula.validator');
const { bulkSchema, bulkConfiguration, bulkApprovalSchema, approveBulkConfiguration } = require('./parameterConfiguration.routes');

router.use(authenticate, authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST));
const handle = (fn) => catchAsync(async (req, res) => {
  if (!req.laboratoryId) throw ApiError.forbidden('Laboratory context is required.');
  try {
    return sendSuccess(res, 200, 'Formula request completed', await fn(req));
  } catch (error) {
    if (error instanceof FormulaError) throw ApiError.badRequest(error.message);
    if (error instanceof mongoose.Error.VersionError || error.code === 11000) {
      throw ApiError.conflict('Formula changed or key already exists. Refresh and try again.');
    }
    throw error;
  }
});
const get = async (req, session = null) => {
  const formula = await Formula.findOne({ _id: req.params.id, laboratoryId: req.laboratoryId }).session(session);
  if (!formula) throw ApiError.notFound('Formula not found.');
  return formula;
};
const latest = (formula) => formula.versions.at(-1);
const select = (formula, number) => {
  const revision = number == null ? latest(formula) : formula.versions.find((item) => item.number === number);
  if (!revision) throw ApiError.notFound('Formula version not found.');
  return revision;
};
const params = validate(Joi.object({ id: id.required() }), 'params');
const audit = (req, formula, action, session, beforeJson = null) => logAuditEvent({
  laboratoryId: req.laboratoryId, actorId: req.user._id, actorRole: req.user.role,
  entityType: 'Formula', entityId: formula._id, action,
  beforeJson, afterJson: action === 'DELETE' ? null : formula.toObject(), req, session,
});
const transaction = (callback) => mongoose.connection.transaction(callback);
const mutate = (action, change, schema = {}) => [
  params, validate(Joi.object({ expectedRevision: Joi.number().integer().min(0).required(), ...schema })),
  handle((req) => transaction(async (session) => {
    const formula = await get(req, session);
    if (formula.__v !== req.body.expectedRevision) throw ApiError.conflict('Formula revision changed.');
    if (formula.archivedAt) throw ApiError.conflict('Archived formulas are read-only.');
    const before = formula.toObject();
    await change(req, formula, session);
    await formula.save({ session });
    await audit(req, formula, action, session, before);
    return formula;
  })),
];
const addVersion = (req, formula, source, restoredFrom) => {
  validateDefinition(source);
  formula.versions.push({ number: latest(formula).number + 1, definition: source,
    createdBy: req.user._id, restoredFrom });
};

const rawDraftFilter = (req) => ({
  $or: [{ laboratoryId: req.laboratoryId }, { laboratoryId: null }],
  status: 'draft', approvalStatus: 'pending', isActive: false, expression: { $type: 'string' },
  'versions.0': { $exists: false },
});
const usageFilter = (req) => ({
  laboratoryId: req.laboratoryId,
  $or: [{ 'draft.formula.formulaId': req.params.id }, { 'approved.formula.formulaId': req.params.id }],
});
const lockAssignments = (req, session) => Configuration.updateOne({
  laboratoryId: req.laboratoryId, testId: '__dependency_graph__', parameterId: '__approval_lock__',
}, { $inc: { __v: 1 } }, { upsert: true, session });
const requireUnused = async (req, session) => {
  await lockAssignments(req, session);
  if (await Configuration.exists(usageFilter(req)).session(session)) {
    throw ApiError.conflict('Unassign or replace all draft and approved mappings before retiring this formula.');
  }
};
router.get('/', handle(async (req) => {
  const [managed, raw, configs] = await Promise.all([
    Formula.find({ laboratoryId: req.laboratoryId, 'versions.0': { $exists: true } }).lean(),
    Formula.find(rawDraftFilter(req)).lean(),
    Configuration.find({ laboratoryId: req.laboratoryId, $or: [
      { 'approved.formula.formulaId': { $exists: true } },
      { 'draft.formula.formulaId': { $exists: true } },
    ] }).select('testId parameterId approved.formula.formulaId draft.formula.formulaId').lean(),
  ]);
  const byKey = new Map(managed.map((formula) => [formula.key, formula]));
  const shared = new Map();
  for (const record of raw) {
    const { key, definition: draft } = adaptFormula(record);
    if (!shared.has(key) || record.laboratoryId) {
      shared.set(key, { _id: record._id, key, importedDraft: true, activeVersion: null,
        versions: [{ number: 1, definition: draft }] });
    }
  }
  for (const [key, draft] of shared) if (!byKey.has(key)) byKey.set(key, draft);
  const usages = new Map();
  const labels = new Map();
  if (configs.length) {
    const groups = await TestGroup.find({
      $or: [{ laboratoryId: req.laboratoryId }, { laboratoryId: null }],
    }).select('name tests panels').sort({ laboratoryId: 1 }).lean();
    for (const group of groups) {
      for (const test of [...(group.tests || []), ...(group.panels || [])]) {
        const testId = parameterId(test);
        if (!testId) continue;
        for (const parameter of test.parameters?.length ? test.parameters : [{ id: 'primary', name: test.name }]) {
          labels.set(JSON.stringify([testId, parameterId(parameter)]), {
            testName: test.name, parameterName: parameter.name, category: group.name,
          });
        }
      }
    }
  }
  for (const config of configs) {
    for (const formulaId of new Set([config.draft?.formula?.formulaId, config.approved?.formula?.formulaId].filter(Boolean))) {
      const entries = usages.get(String(formulaId)) || [];
      entries.push({ testId: config.testId, parameterId: config.parameterId,
        approved: String(config.approved?.formula?.formulaId) === String(formulaId),
        draft: String(config.draft?.formula?.formulaId) === String(formulaId),
        ...labels.get(JSON.stringify([config.testId, config.parameterId])) });
      usages.set(String(formulaId), entries);
    }
  }
  return [...byKey.values()].map((formula) => ({
    ...formula, usages: usages.get(String(formula._id)) || [],
  })).sort((a, b) => a.key.localeCompare(b.key));
}));
router.post('/', validate(Joi.object({
  key: Joi.string().pattern(/^[a-z][a-z0-9-]*$/).max(80).required(), definition,
})), handle((req) => transaction(async (session) => {
  validateDefinition(req.body.definition);
  const [formula] = await Formula.create([{
    laboratoryId: req.laboratoryId, key: req.body.key,
    versions: [{ number: 1, definition: req.body.definition, createdBy: req.user._id }],
  }], { session });
  await audit(req, formula, 'CREATE', session);
  return formula;
})));
router.post('/validate', validate(Joi.object({ definition })), handle((req) => {
  validateDefinition(req.body.definition);
  return { valid: true };
}));
const importRows = Joi.object({
  entries: Joi.array().min(1).max(100).items(Joi.object({
    key: Joi.string().pattern(/^[a-z][a-z0-9-]*$/).max(80).required(), definition,
  })).required(),
});
async function reviewImport(req, session) {
  const entries = req.body.entries;
  if (new Set(entries.map((row) => row.key)).size !== entries.length) {
    throw ApiError.badRequest('The import contains duplicate formula keys.');
  }
  const existing = await Formula.find({
    laboratoryId: req.laboratoryId, key: { $in: entries.map((row) => row.key) },
  }).select('key').session(session).lean();
  const keys = new Set(existing.map((row) => row.key));
  return entries.map((row) => {
    try {
      validateDefinition(row.definition);
      return { key: row.key, status: keys.has(row.key) ? 'EXISTS' : 'DRAFT_READY' };
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      return { key: row.key, status: 'INVALID', message: error.message };
    }
  });
}
router.post('/import/preview', validate(importRows), handle((req) => reviewImport(req, null)));
router.post('/import/drafts', validate(importRows), handle((req) => transaction(async (session) => {
  const review = await reviewImport(req, session);
  if (review.some((row) => row.status === 'INVALID')) throw ApiError.badRequest('Fix invalid formulas before importing.');
  const candidates = new Set(review.filter((row) => row.status === 'DRAFT_READY').map((row) => row.key));
  const documents = req.body.entries.filter((row) => candidates.has(row.key)).map(({ key, definition }) => ({
    laboratoryId: req.laboratoryId, key, versions: [{ number: 1, definition, createdBy: req.user._id }],
  }));
  const added = documents.length ? await Formula.create(documents, { session, ordered: true }) : [];
  for (const row of added) await audit(req, row, 'IMPORT_DRAFT', session);
  return { imported: added.length, skipped: review.length - added.length, ids: added.map((row) => row._id) };
})));
router.post('/preview', validate(Joi.object({ definition, values: values.required() })),
  handle((req) => calculate(req.body.definition, req.body.values)));
router.post('/assignments/bulk', validate(bulkSchema), handle((req) =>
  req.body.preview ? bulkConfiguration(req, null) : transaction((session) => bulkConfiguration(req, session))));
router.post('/assignments/approve-bulk', validate(bulkApprovalSchema),
  handle((req) => transaction((session) => approveBulkConfiguration(req, session))));
router.post('/approve-bulk', validate(Joi.object({
  entries: Joi.array().min(1).max(30).unique('formulaId').items(Joi.object({
    formulaId: id.required(), version: version.required(),
    expectedRevision: Joi.number().integer().min(0).required(),
  })).required(),
})), handle((req) => transaction(async (session) => {
  for (const entry of req.body.entries) {
    const formula = await Formula.findOne({ _id: entry.formulaId, laboratoryId: req.laboratoryId }).session(session);
    if (!formula) throw ApiError.notFound('A selected formula was not found.');
    if (formula.__v !== entry.expectedRevision || formula.archivedAt) {
      throw ApiError.conflict('A selected formula changed. Refresh and review the selection.');
    }
    const revision = select(formula, entry.version);
    if (revision.approvedAt) throw ApiError.conflict('A selected version has already been approved.');
    validateDefinition(revision.definition);
    const before = formula.toObject();
    revision.approvedBy = req.user._id;
    revision.approvedAt = new Date();
    await formula.save({ session });
    await audit(req, formula, 'APPROVE', session, before);
  }
  return { approved: req.body.entries.length };
})));

router.post('/:id/import-draft', params, handle((req) => transaction(async (session) => {
  const source = await Formula.findOne({ ...rawDraftFilter(req), _id: req.params.id }).session(session).lean();
  if (!source) throw ApiError.notFound('Seed draft not found.');
  const { key, definition: draft } = adaptFormula(source);
  const existing = await Formula.findOne({ laboratoryId: req.laboratoryId, key, 'versions.0': { $exists: true } }).session(session);
  if (existing) return existing;
  const seed = { number: 1, definition: draft, createdBy: req.user._id };
  let record;
  if (source.laboratoryId) {
    record = await Formula.findOneAndUpdate({ ...rawDraftFilter(req), _id: source._id }, {
      $set: { key, versions: [seed], activeVersion: null, __v: 0 },
    }, { session, new: true });
  } else {
    [record] = await Formula.create([{ laboratoryId: req.laboratoryId, key, versions: [seed] }], { session });
  }
  if (!record) throw ApiError.conflict('Seed draft changed.');
  await audit(req, record, 'IMPORT_DRAFT', session);
  return record;
})));
router.get('/:id', params, handle(get));
router.get('/:id/usages', params, handle(async (req) => {
  await get(req);
  return require('../models/ParameterConfiguration').find({
    laboratoryId: req.laboratoryId,
    $or: [{ 'draft.formula.formulaId': req.params.id }, { 'approved.formula.formulaId': req.params.id }],
  }).lean();
}));
router.get('/:id/audit', params, handle(async (req) => {
  await get(req);
  return AuditEvent.find({ laboratoryId: req.laboratoryId, entityType: 'Formula', entityId: req.params.id })
    .sort({ occurredAt: -1 }).limit(100).select('-ipAddress').lean();
}));
router.post('/:id/duplicate', params, validate(Joi.object({
  key: Joi.string().pattern(/^[a-z][a-z0-9-]*$/).max(80).required(), version,
})), handle((req) => transaction(async (session) => {
  const source = select(await get(req, session), req.body.version);
  validateDefinition(source.definition);
  const [copy] = await Formula.create([{
    laboratoryId: req.laboratoryId, key: req.body.key,
    versions: [{ number: 1, definition: source.definition, createdBy: req.user._id }],
  }], { session });
  await audit(req, copy, 'DUPLICATE', session);
  return copy;
})));
router.get('/:id/activation-impact/:version', validate(Joi.object({ id: id.required(), version: version.required() }), 'params'), handle(async (req) => {
  const formula = await get(req);
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version < 1) throw ApiError.badRequest('Invalid formula version.');
  select(formula, version);
  const assignments = await require('../models/ParameterConfiguration').find({
    laboratoryId: req.laboratoryId, 'approved.formula.formulaId': String(formula._id),
    'approved.formula.version': { $ne: version },
  }).select('testId parameterId approved.formula.version').lean();
  return { version, assignments };
}));
router.get('/:id/versions', params, handle(async (req) => (await get(req)).versions));
router.patch('/:id', ...mutate('DRAFT', (req, formula) => addVersion(req, formula, req.body.definition), { definition }));
router.post('/:id/validate', params, validate(Joi.object({ version })), handle(async (req) => {
  validateDefinition(select(await get(req), req.body.version).definition);
  return { valid: true };
}));
router.post('/:id/preview', params, validate(Joi.object({ version, values: values.required() })),
  handle(async (req) => calculate(select(await get(req), req.body.version).definition, req.body.values)));
router.post('/:id/approve', authorize(ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR), ...mutate('APPROVE', (req, formula) => {
  const revision = select(formula, req.body.version);
  if (revision.approvedAt) throw ApiError.conflict('Version is already approved.');
  revision.approvedBy = req.user._id;
  revision.approvedAt = new Date();
}, { version: version.required() }));
router.post('/:id/activate', authorize(ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR), ...mutate('ACTIVATE', async (req, formula, session) => {
  await lockAssignments(req, session);
  const revision = select(formula, req.body.version);
  if (!revision.approvedAt) throw ApiError.conflict('Approve the formula version first.');
  const incompatible = await require('../models/ParameterConfiguration').exists({
    laboratoryId: req.laboratoryId, 'approved.formula.formulaId': String(formula._id),
    'approved.formula.version': { $ne: revision.number },
  }).session(session);
  if (incompatible) throw ApiError.conflict('Existing approved assignments use another version. Review them before activation.');
  formula.activeVersion = revision.number;
}, { version: version.required() }));
router.post('/:id/deactivate', ...mutate('DEACTIVATE', async (req, formula, session) => {
  await requireUnused(req, session);
  formula.activeVersion = null;
}));
router.post('/:id/archive', ...mutate('ARCHIVE', async (req, formula, session) => {
  await requireUnused(req, session);
  formula.activeVersion = null;
  formula.archivedAt = new Date();
  formula.archivedBy = req.user._id;
}));
router.delete('/:id', params, validate(Joi.object({
  expectedRevision: Joi.number().integer().min(0).required(),
})), handle((req) => transaction(async (session) => {
  const formula = await get(req, session);
  if (formula.__v !== req.body.expectedRevision) throw ApiError.conflict('Formula revision changed.');
  if (formula.archivedAt || formula.activeVersion || formula.versions.some((item) => item.approvedAt)) {
    throw ApiError.conflict('Only unused, unapproved drafts can be deleted.');
  }
  await requireUnused(req, session);
  const history = await Configuration.exists({
    laboratoryId: req.laboratoryId, 'approvalHistory.configuration.formula.formulaId': req.params.id,
  }).session(session);
  const report = await Report.exists({
    laboratoryId: req.laboratoryId, $or: [
      { 'items.formulaSnapshot.formulaId': req.params.id },
      { 'finalizedRevisions.items.formulaSnapshot.formulaId': req.params.id },
    ],
  }).session(session);
  if (history || report) throw ApiError.conflict('This formula has clinical or assignment history.');
  await audit(req, formula, 'DELETE', session, formula.toObject());
  await formula.deleteOne({ session });
  return { deleted: true };
})));
router.post('/:id/restore', ...mutate('RESTORE_DRAFT', (req, formula) => {
  const revision = select(formula, req.body.version);
  if (!revision.approvedAt) throw ApiError.conflict('Only approved versions can be restored.');
  addVersion(req, formula, revision.definition, revision.number);
}, { version: version.required() }));
module.exports = router;
