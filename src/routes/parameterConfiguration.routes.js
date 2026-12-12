const { listDependencyCandidates } = require('../services/dependencyCandidates.service');
const { parameterId, withEffectiveParameterUnits } = require('../services/catalogueParameters.service');
const { aliasesForDependency, normalizeClinicalName } = require('../utils/formulaDependency');
const { matchFormulaTarget } = require('../utils/formulaTargets');
const router = require('express').Router({ mergeParams: true });
const Joi = require('joi');
const { isDeepStrictEqual } = require('node:util');
const mongoose = require('mongoose');
const Configuration = require('../models/ParameterConfiguration');
const Formula = require('../models/Formula');
const Test = require('../models/Test');
const Report = require('../models/Report');
const TestGroup = require('../models/TestGroup');
const { authenticate, authorize } = require('../middlewares/auth');
const validate = require('../middlewares/validate');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { ROLES } = require('../constants/roles');
const { sendSuccess } = require('../utils/response');
const { logAuditEvent } = require('../services/audit.service');
const { convert, convertFormulaOutput, outputPrecisionFor } = require('../services/formula.service');

const option = Joi.object({
  id: Joi.string().hex().length(24),
  label: Joi.string().trim().max(120).required(),
  value: Joi.string().trim().max(120).required(),
  reportLabel: Joi.string().trim().max(120).allow('').default(''),
  interpretation: Joi.string().valid('normal', 'abnormal', 'review').allow(null).default(null),
  isActive: Joi.boolean().default(true),
});
const result = Joi.object({
  control: Joi.string().valid('numeric', 'integer', 'decimal', 'text', 'textarea', 'select', 'radio',
    'multi-select', 'calculated', 'document').required(),
  required: Joi.boolean().default(true),
  options: Joi.array().items(option).max(100).default([]),
});
const formula = Joi.object({
  formulaId: Joi.string().hex().length(24).required(),
  version: Joi.number().integer().positive().required(),
  outputDecimalPlaces: Joi.number().integer().min(0).max(10),
  bindings: Joi.array().max(24).items(Joi.object({
    variable: Joi.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/).required(),
    sourceType: Joi.string().valid('local', 'master', 'cross-service', 'required-measurement'),
    parameterId: Joi.string().max(100),
    masterTestId: Joi.string().hex().length(24),
    sourceTestId: Joi.string().max(100),
    constant: Joi.number(),
  }).or('parameterId', 'constant', 'masterTestId')).required(),
}).allow(null);
const expectedRevision = Joi.number().integer().min(-1).required();

router.use(authenticate, authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST));

const resolveTarget = async (req, session) => {
  const { testId, paramId } = req.params;
  const filter = { $or: [{ laboratoryId: req.laboratoryId }, { laboratoryId: null }] };
  const identities = [testId];
  if (mongoose.isValidObjectId(testId)) identities.push(new mongoose.Types.ObjectId(testId));
  const groups = await TestGroup.find({
    ...filter, $and: [{ $or: ['tests.id', 'tests._id', 'panels.id', 'panels._id'].map((field) => ({ [field]: { $in: identities } })) }],
  }).sort({ laboratoryId: -1 }).session(session).lean();
  const lookup = groups.flatMap((group) => [...(group.tests || []), ...(group.panels || [])]);
  let service = lookup.find((item) => String(item.id || item._id) === testId);
  if (!service) {
    const panel = mongoose.isValidObjectId(testId) && await TestGroup.findOne({ ...filter, _id: identities.at(-1), recordType: 'panel' }).session(session).lean();
    if (panel) service = { ...panel, parameters: panel.panels?.[0]?.parameters };
  }
  if (!service && mongoose.isValidObjectId(testId)) {
    service = await Test.findOne({ ...filter, _id: testId }).session(session).lean();
  }
  const parameters = service?.parameters?.length ? service.parameters : service ? [{ ...service, id: 'primary' }] : [];
  const resolved = await withEffectiveParameterUnits(req.laboratoryId, parameters, session);
  const parameter = resolved.find((item) => parameterId(item) === paramId);
  if (!parameter) throw ApiError.notFound('Catalogue parameter not found.');
  return { parameter, parameters: resolved };
};

const handle = (fn) => catchAsync(async (req, res) => {
  if (!req.laboratoryId) throw ApiError.forbidden('Laboratory context is required.');
  const key = { laboratoryId: req.laboratoryId, testId: req.params.testId, parameterId: req.params.paramId };
  try {
    return sendSuccess(res, 200, 'Parameter configuration', await fn(req, key));
  } catch (error) {
    if (error instanceof mongoose.Error.VersionError || error.code === 11000) throw ApiError.conflict('Configuration changed.');
    throw error;
  }
});

const read = (project) => handle(async (req, key) => {
  const target = await resolveTarget(req, null);
  return project(await Configuration.findOne(key).lean(), req, target);
});
async function saveConfig(req, key, action, change, session) {
  if (['CONFIGURATION_DRAFT', 'FORMULA_DRAFT', 'APPROVE_CONFIGURATION'].includes(action)) {
    await Configuration.updateOne({
      laboratoryId: req.laboratoryId, testId: '__dependency_graph__', parameterId: '__approval_lock__',
    }, { $inc: { __v: 1 } }, { upsert: true, session });
  }
  const target = await resolveTarget(req, session);
  const stored = await Configuration.findOne(key).session(session);
  if ((stored?.__v ?? -1) !== req.body.expectedRevision) throw ApiError.conflict('Configuration changed.');
  const config = stored || new Configuration(key);
  const before = stored?.toObject();
  const draft = structuredClone(config.draft || {});
  await change(req, draft, target, session, config);
  config.draft = draft;
  await config.save({ session });
  await logAuditEvent({
    laboratoryId: req.laboratoryId, actorId: req.user._id, actorRole: req.user.role,
    entityType: 'ParameterConfiguration', entityId: config._id, action, req, session,
    beforeJson: before || null,
    afterJson: config.toObject(),
  });
  return config;
}

const write = (action, body, change) => [
  validate(Joi.object({ expectedRevision, ...body })),
  handle((req, key) => mongoose.connection.transaction((session) => saveConfig(req, key, action, change, session))),
];
const optionsFor = (draft) => {
  if (!draft.result) draft.result = { control: 'select', required: true, options: [] };
  return draft.result.options;
};
const setOptions = (draft, options) => {
  if (new Set(options.map((item) => item.id)).size !== options.length ||
      new Set(options.map((item) => item.value)).size !== options.length) {
    throw ApiError.badRequest('Option IDs and values must be unique.');
  }
  optionsFor(draft);
  draft.result.options = options.map((item, index) => ({ ...item, order: index + 1 }));
};
const newId = () => new mongoose.Types.ObjectId().toString();

const { validateRanges, evaluateRange } = require('../services/clinicalRange.service');
const clinicalRange = Joi.object({
  id: Joi.string().hex().length(24),
  name: Joi.string().trim().max(120).required(),
  gender: Joi.string().valid('All', 'Male', 'Female').required(),
  minAge: Joi.number().min(0).allow(null),
  maxAge: Joi.number().min(0).allow(null),
  ageUnit: Joi.string().valid('Days', 'Months', 'Years').default('Years'),
  low: Joi.number().allow(null),
  high: Joi.number().allow(null),
  includeLow: Joi.boolean().default(true),
  includeHigh: Joi.boolean().default(true),
  unit: Joi.string().trim().allow('').max(80).required(),
  display: Joi.string().trim().max(160).required(),
  source: Joi.string().trim().allow('').max(300).default(''),
  notes: Joi.string().trim().allow('').max(1000).default(''),
  active: Joi.boolean().default(true),
});
const clinicalRanges = Joi.array().items(clinicalRange).max(100);
const changeReason = Joi.string().trim().min(3).max(500).required();
const rangeUnit = (target) => target.parameter.unit || '';
function assertRanges(ranges, target) {
  const message = validateRanges(ranges, rangeUnit(target));
  if (message) throw ApiError.badRequest(message);
}
router.get('/reference-ranges', read((config, req, target) => ({
  draft: config?.rangeDraft, approved: config?.rangeApproved, history: config?.rangeHistory || [],
  revision: config?.__v ?? -1, unit: rangeUnit(target),
})));
router.post('/reference-ranges/preview', validate(Joi.object({
  ranges: clinicalRanges.required(),
  gender: Joi.string().valid('Male', 'Female', 'Other').required(),
  age: Joi.number().min(0).allow(null),
  ageUnit: Joi.string().valid('Days', 'Months', 'Years').required(),
  value: Joi.string().allow('').max(100).required(),
})), handle(async (req) => {
  const target = await resolveTarget(req, null);
  assertRanges(req.body.ranges, target);
  return evaluateRange(req.body.ranges, req.body, rangeUnit(target), req.body.value);
}));
router.put('/reference-ranges', ...write('REFERENCE_RANGE_DRAFT', {
  ranges: clinicalRanges.required(), reason: changeReason, flaggingEnabled: Joi.boolean().default(true),
}, (req, draft, target, session, config) => {
  assertRanges(req.body.ranges, target);
  const before = config.rangeDraft || config.rangeApproved;
  const previousRanges = before?.ranges || [];
  const ranges = req.body.ranges.map((range) => ({
    ...range, id: range.id && previousRanges.some((previous) => previous.id === range.id) ? range.id : newId(),
  }));
  if (new Set(ranges.map((range) => range.id)).size !== ranges.length) throw ApiError.badRequest('Duplicate range IDs.');
  const retained = new Set(ranges.map((range) => range.id));
  for (const range of config.rangeApproved?.ranges || []) {
    if (!retained.has(range.id)) ranges.push({ ...range, active: false });
  }
  config.rangeDraft = { ranges, flaggingEnabled: req.body.flaggingEnabled, reason: req.body.reason, modifiedBy: req.user._id, modifiedAt: new Date() };
  config.rangeHistory.push({ action: 'DRAFT', before, after: config.rangeDraft });
}));
router.post('/reference-ranges/approve', ...write('REFERENCE_RANGE_APPROVED', { reason: changeReason },
  (req, draft, target, session, config) => {
    if (!config.rangeDraft) throw ApiError.badRequest('Save a draft first.');
    assertRanges(config.rangeDraft.ranges, target);
    const before = config.rangeApproved;
    config.rangeApproved = { ...config.rangeDraft, version: (before?.version || 0) + 1,
      approvedBy: req.user._id, approvedAt: new Date(), approvalReason: req.body.reason };
    config.rangeDraft = undefined;
    config.rangeHistory.push({ action: 'APPROVE', before, after: config.rangeApproved });
  }));

router.get('/result-config', read((config) => config || null));
function targetUnitError(definition, unit) {
  try {
    convertFormulaOutput(1, definition, unit);
    return null;
  } catch (error) {
    if (error.status !== 'INVALID_UNIT') throw error;
    return error.message;
  }
}
router.get('/formula-suggestions', read(async (_, req, target) => {
  const formulas = await Formula.find({
    laboratoryId: req.laboratoryId, 'versions.0': { $exists: true },
  }).lean();
  const entries = formulas.map((formula) => {
    const active = formula.versions.find((item) => item.approvedAt && item.number === formula.activeVersion);
    const revision = active || formula.versions.at(-1);
    return { key: formula.key, formula, revision, active: Boolean(active), definition: revision.definition };
  });
  const match = matchFormulaTarget(target.parameter.name, entries.filter((entry) => entry.active)) ||
    matchFormulaTarget(target.parameter.name, entries);
  if (!match) return null;
  const { formula, revision, definition } = match;
  if (!match.active) return {
    formulaId: String(formula._id), version: revision.number, bindings: [],
    blockedReason: definition.name + ' needs an approved and enabled version before assignment.',
    needsFormulaActivation: true,
  };
  const blockedReason = definition.requiredContext || ['egfr', 'uacr', 'urine-albumin-24h'].includes(formula.key)
    ? 'Verified collection metadata is required before this formula can be assigned.'
    : targetUnitError(definition, target.parameter.unit);
  const bindings = [];
  for (const dependency of definition.dependencies) {
    if (dependency.source === 'constant') continue;
    const aliases = aliasesForDependency(dependency.variable);
    const matches = target.parameters.filter((parameter) => {
      const id = parameterId(parameter);
      if (!id || id === req.params.paramId || !aliases.includes(normalizeClinicalName(parameter.name))) return false;
      try { convert(1, parameter.unit, dependency.requiredUnit, dependency); return true; }
      catch (error) { if (error.status !== 'INVALID_UNIT') throw error; return false; }
    });
    if (matches.length === 1) {
      bindings.push({ variable: dependency.variable, parameterId: parameterId(matches[0]) });
      continue;
    }
    if (matches.length || blockedReason) continue;
    const catalogue = await listDependencyCandidates(req.laboratoryId, dependency);
    const crossServicePool = catalogue.filter((item) =>
      item.sourceType === 'cross-service' &&
      item.sourceTestId !== req.params.testId &&
      item.compatible &&
      aliases.includes(normalizeClinicalName(item.name))
    );
    const preferredCbc = ['anc', 'alc', 'amc', 'aec', 'abc'].includes(formula.key)
      ? crossServicePool.filter((item) => /^(cbc|completebloodcount(?:cbc)?)$/.test(normalizeClinicalName(item.investigation)))
      : [];
    const selectedPool = preferredCbc.length === 1 ? preferredCbc : crossServicePool;
    if (selectedPool.length === 1) {
      bindings.push({
        variable: dependency.variable,
        sourceType: 'cross-service',
        sourceTestId: selectedPool[0].sourceTestId,
        parameterId: selectedPool[0].parameterId,
      });
    } else if (!selectedPool.length) {
      const masters = catalogue.filter((item) => item.sourceType === 'master' && item.masterTestId !== req.params.testId &&
        item.compatible && aliases.includes(normalizeClinicalName(item.name)));
      if (masters.length === 1) bindings.push({
        variable: dependency.variable, sourceType: 'master', masterTestId: masters[0].masterTestId,
      });
    }
  }
  return { formulaId: String(formula._id), version: revision.number, bindings, blockedReason,
    outputDecimalPlaces: outputPrecisionFor(definition, target.parameter.unit),
    missingInputs: definition.dependencies.filter((dependency) =>
      !bindings.some((binding) => binding.variable === dependency.variable)).map((dependency) => dependency.variable) };
}));
const dependencyQuery = Joi.object({
  formulaId: Joi.string().hex().length(24).required(), version: Joi.number().integer().positive().required(),
  variable: Joi.string().max(32).required(), search: Joi.string().max(100).allow('').default(''),
});
router.get('/dependency-candidates', read(async (_, req) => {
    const { error, value } = dependencyQuery.validate(req.query);
    if (error) throw ApiError.badRequest(error.message);
    const { formulaId, version, variable, search } = value;
    const record = await Formula.findOne({ _id: formulaId, laboratoryId: req.laboratoryId }).lean();
    const revision = record?.versions.find((item) => item.number === version);
    const dependency = revision?.definition.dependencies.find((item) => item.variable === variable);
    if (!dependency || dependency.source === 'constant') return [];
    const entries = await listDependencyCandidates(req.laboratoryId, dependency, search);
    return entries.filter((entry) => entry.sourceTestId !== req.params.testId).slice(0, 100);
  }));
router.get('/formula-config', read((config) => ({ draft: config?.draft?.formula, approved: config?.approved?.formula, __v: config?.__v ?? -1 })));
const setResultDraft = (draft, resultConfig) => {
  const previous = optionsFor(draft);
  const next = resultConfig.options.map((item) => {
    if (item.id && !previous.some((existing) => existing.id === item.id)) throw ApiError.badRequest('Unknown option ID.');
    return { ...item, id: item.id || newId() };
  });
  for (const old of previous) if (!next.some((item) => item.id === old.id)) next.push({ ...old, isActive: false });
  draft.result = resultConfig;
  setOptions(draft, next);
};
router.patch('/result-config', ...write('RESULT_DRAFT', { result: result.required() }, (req, draft) => {
  setResultDraft(draft, req.body.result);
}));
router.get('/result-options', read((config) => ({ options: config?.draft?.result?.options || [], __v: config?.__v ?? -1 })));
router.post('/result-options', ...write('ADD_OPTION', { option: option.fork('id', (schema) => schema.forbidden()).required() },
  (req, draft) => setOptions(draft, [...optionsFor(draft), { ...req.body.option, id: newId() }])));
router.patch('/result-options/:optionId', ...write('EDIT_OPTION', { option: option.fork('id', (schema) => schema.forbidden()).required() },
  (req, draft) => {
    const options = optionsFor(draft);
    if (!options.some((item) => item.id === req.params.optionId)) throw ApiError.notFound('Option not found.');
    setOptions(draft, options.map((item) => item.id === req.params.optionId ? { ...item, ...req.body.option } : item));
  }));
router.delete('/result-options/:optionId', ...write('REMOVE_OPTION', {}, async (req, draft, target, session) => {
  const options = optionsFor(draft);
  if (!options.some((item) => item.id === req.params.optionId)) throw ApiError.notFound('Option not found.');
  const id = req.params.optionId;
  const used = await Report.exists({ laboratoryId: req.laboratoryId, $or: [
    { 'items.selectedOptions.id': id }, { 'finalizedRevisions.items.selectedOptions.id': id },
  ] }).session(session);
  setOptions(draft, used ? options.map((item) => item.id === id ? { ...item, isActive: false } : item)
    : options.filter((item) => item.id !== id));
}));
router.put('/result-options/reorder', ...write('REORDER_OPTIONS', { ids: Joi.array().items(Joi.string()).required() }, (req, draft) => {
  const map = new Map(optionsFor(draft).map((item) => [item.id, item]));
  const ordered = req.body.ids.map((id) => map.get(id));
  if (ordered.length !== map.size || ordered.some((item) => !item)) throw ApiError.badRequest('Supply all option IDs.');
  setOptions(draft, ordered);
}));

async function validateFormula(req, assignment, target, session) {
  const record = await Formula.findOne({ laboratoryId: req.laboratoryId, _id: assignment.formulaId }).session(session).lean();
  const version = record?.versions.find((item) => item.number === assignment.version && item.approvedAt);
  if (!version || record.activeVersion !== assignment.version) throw ApiError.badRequest('Select an active, approved formula version.');
  if (version.definition.requiredContext || ['egfr', 'uacr', 'urine-albumin-24h'].includes(record.key)) {
    throw ApiError.badRequest('This formula requires verified collection metadata before it can be assigned.');
  }
  const dependencies = version.definition.dependencies;
  if (assignment.bindings.length !== dependencies.length || new Set(assignment.bindings.map((item) => item.variable)).size !== dependencies.length) {
    throw ApiError.badRequest('Bind every formula variable exactly once.');
  }
  let globalCandidates;
  for (const binding of assignment.bindings) {
    const dep = dependencies.find((item) => item.variable === binding.variable);
    if (!dep) throw ApiError.badRequest('Unknown formula variable.');
    if (binding.constant !== undefined) {
      if (dep.source !== 'constant' || binding.sourceType || binding.parameterId || binding.masterTestId || binding.sourceTestId) throw ApiError.badRequest('This dependency requires a measured input.');
      continue;
    }
    if (dep.source === 'constant') throw ApiError.badRequest('Supply an approved method constant.');
    if (binding.sourceType && binding.sourceType !== 'local') {
      if (binding.sourceType === 'cross-service' ? (!binding.sourceTestId || !binding.parameterId || binding.masterTestId || binding.sourceTestId === req.params.testId)
        : (!binding.masterTestId || binding.parameterId || binding.sourceTestId)) {
        throw ApiError.badRequest('Incomplete external dependency selector.');
      }
      globalCandidates = await listDependencyCandidates(req.laboratoryId, dep, '', session);
      const expectedType = binding.sourceType === 'required-measurement' ? 'master' : binding.sourceType;
      const candidates = globalCandidates.filter((entry) => entry.sourceType === expectedType &&
        (expectedType === 'master' ? entry.masterTestId === binding.masterTestId
          : entry.sourceTestId === binding.sourceTestId && entry.parameterId === binding.parameterId));
      if (candidates.length !== 1) throw ApiError.badRequest('External dependency is missing or ambiguous.');
      const [entry] = candidates;
      if (!entry.compatible) throw ApiError.badRequest(entry.reason + ' Parameter: ' + entry.name + ' (' +
        (entry.parameterId || entry.masterTestId) + ').');
      binding.sourceName = entry.name;
      binding.sourceUnit = entry.unit;
      assignment.bindingVersion = 2;
      continue;
    }
    if (binding.masterTestId || binding.sourceTestId) throw ApiError.badRequest('Local dependencies must use the nested parameter ID.');
    const source = target.parameters.find((item) => parameterId(item) === binding.parameterId);
    if (!source || binding.parameterId === req.params.paramId) throw ApiError.badRequest('Invalid dependency parameter.');
    try { convert(1, source.unit, dep.requiredUnit, dep); }
    catch (error) {
      if (error.status !== 'INVALID_UNIT') throw error;
      throw ApiError.badRequest(error.message + ' Parameter: ' + source.name + ' (' + parameterId(source) + ').');
    }
  }
  const unitError = targetUnitError(version.definition, target.parameter.unit);
  if (unitError) throw ApiError.badRequest(unitError);
}
router.post('/validate-formula', validate(Joi.object({ formula: formula.required() })), handle(async (req) => {
  const target = await resolveTarget(req, null);
  if (req.body.formula) await validateFormula(req, req.body.formula, target, null);
  return { valid: true };
}));
async function changeConfigurationDraft(req, draft, target, session) {
  const { result: resultConfig, formula: assignment } = req.body;
  if ((resultConfig.control === 'calculated') !== Boolean(assignment)) {
    throw ApiError.badRequest('Select a formula for a calculated result.');
  }
  if (assignment) await validateFormula(req, assignment, target, session);
  setResultDraft(draft, resultConfig);
  draft.formula = assignment;
}
router.patch('/configuration-draft', ...write('CONFIGURATION_DRAFT', {
  result: result.required(), formula: formula.required(),
}, changeConfigurationDraft));

const bulkSchema = Joi.object({
  entries: Joi.array().min(1).max(20).items(Joi.object({
    testId: Joi.string().max(100).required(), parameterId: Joi.string().max(100).required(),
    expectedRevision, result: result.required(), formula: formula.required(),
  })).required(),
  preview: Joi.boolean().default(true),
});

async function bulkConfiguration(req, session) {
  const entries = req.body.entries;
  if (new Set(entries.map((entry) => JSON.stringify([entry.testId, entry.parameterId]))).size !== entries.length) {
    throw ApiError.badRequest('Each target parameter can appear only once.');
  }
  const results = [];
  for (const entry of entries) {
    const key = { laboratoryId: req.laboratoryId, testId: entry.testId, parameterId: entry.parameterId };
    const targetRequest = Object.assign(Object.create(req), {
      params: { testId: entry.testId, paramId: entry.parameterId }, body: structuredClone(entry),
    });
    if (!req.body.preview) {
      const config = await saveConfig(targetRequest, key, 'CONFIGURATION_DRAFT', changeConfigurationDraft, session);
      results.push({ testId: entry.testId, parameterId: entry.parameterId, revision: config.__v });
      continue;
    }
    const target = await resolveTarget(targetRequest, null);
    const current = await Configuration.findOne(key).lean();
    if ((current?.__v ?? -1) !== entry.expectedRevision) throw ApiError.conflict('A target changed after it was staged.');
    await changeConfigurationDraft(targetRequest, structuredClone(current?.draft || {}), target, null);
    results.push({ testId: entry.testId, parameterId: entry.parameterId, name: target.parameter.name, valid: true });
  }
  return results;
}
router.patch('/formula-config', ...write('FORMULA_DRAFT', { formula: formula.required() }, async (req, draft, target, session) => {
  if (req.body.formula) await validateFormula(req, req.body.formula, target, session);
  draft.formula = req.body.formula;
}));
async function approveConfiguration(req, draft, target, session, config) {
  if (!draft.result && !draft.formula) throw ApiError.badRequest('Save a draft first.');
  if (['select', 'radio', 'multi-select'].includes(draft.result?.control) && !draft.result.options.some((item) => item.isActive)) {
    throw ApiError.badRequest('Add an active option before approval.');
  }
  if ((draft.result?.control === 'calculated') !== Boolean(draft.formula)) {
    throw ApiError.badRequest('Calculated result type and formula assignment must be approved together.');
  }
  if (draft.formula) {
    await validateFormula(req, draft.formula, target, session);
    const peers = await Configuration.find({ laboratoryId: req.laboratoryId, 'approved.formula': { $ne: null } }).session(session).lean();
    const keyFor = (testId, parameterId) => JSON.stringify([testId, parameterId]);
    const root = keyFor(req.params.testId, req.params.paramId);
    const edges = (testId, bindings) => bindings.flatMap((binding) => binding.parameterId
      ? [keyFor(binding.sourceType === 'cross-service' ? binding.sourceTestId : testId, binding.parameterId)] : []);
    const graph = new Map(peers.map((peer) =>
      [keyFor(peer.testId, peer.parameterId), edges(peer.testId, peer.approved?.formula?.bindings || [])]));
    graph.set(root, edges(req.params.testId, draft.formula.bindings));
    const visiting = new Set();
    const complete = new Set();
    const visit = (id) => {
      if (visiting.has(id)) throw ApiError.badRequest('Circular formula dependency.');
      if (complete.has(id)) return;
      visiting.add(id);
      for (const next of graph.get(id) || []) visit(next);
      visiting.delete(id);
      complete.add(id);
    };
    visit(root);
  }
  config.approved = structuredClone(draft);
  config.approvedBy = req.user._id;
  config.approvedAt = new Date();
  config.approvalHistory.push({ revision: config.isNew ? 0 : config.__v + 1, configuration: structuredClone(draft),
    approvedAt: config.approvedAt, approvedBy: config.approvedBy });
}

router.post('/approve-config', authorize(ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR),
  ...write('APPROVE_CONFIGURATION', {}, approveConfiguration));

const bulkApprovalSchema = Joi.object({
  entries: Joi.array().min(1).max(20)
    .unique((first, second) => first.testId === second.testId && first.parameterId === second.parameterId)
    .items(Joi.object({
      testId: Joi.string().max(100).required(),
      parameterId: Joi.string().max(100).required(),
      expectedRevision: Joi.number().integer().min(0).required(),
      reviewed: Joi.boolean().valid(true).required(),
    })).required(),
});

async function approveBulkConfiguration(req, session) {
  const approved = [];
  for (const entry of req.body.entries) {
    const key = { laboratoryId: req.laboratoryId, testId: entry.testId, parameterId: entry.parameterId };
    const targetRequest = Object.assign(Object.create(req), {
      params: { testId: entry.testId, paramId: entry.parameterId },
      body: { expectedRevision: entry.expectedRevision },
    });
    const config = await saveConfig(targetRequest, key, 'APPROVE_CONFIGURATION', async (...args) => {
      const [, draft, , , current] = args;
      if (!draft.formula || isDeepStrictEqual(draft, current.approved)) {
        throw ApiError.conflict('Select a pending formula assignment for each reviewed target.');
      }
      await approveConfiguration(...args);
    }, session);
    approved.push({ testId: entry.testId, parameterId: entry.parameterId, revision: config.__v });
  }
  return approved;
}
module.exports = router;
module.exports.bulkSchema = bulkSchema;
module.exports.bulkConfiguration = bulkConfiguration;
module.exports.bulkApprovalSchema = bulkApprovalSchema;
module.exports.approveBulkConfiguration = approveBulkConfiguration;
