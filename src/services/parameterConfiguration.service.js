const ParameterConfiguration = require('../models/ParameterConfiguration');
const Formula = require('../models/Formula');
const { matchFormulaTarget } = require('../utils/formulaTargets');
const { calculateReport } = require('../utils/formulaGraph');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { getResultFlag, numberFrom } = require('../utils/referenceRange');
const { isDeepStrictEqual } = require('node:util');

async function snapshotConfigurations(laboratoryId, rows, session, { formulasOnly = false, refreshStale = false } = {}) {
  const configs = await ParameterConfiguration.find({
    laboratoryId, testId: { $in: rows.flatMap((row) => [row.bookableTestId, row.testId].filter(Boolean).map(String)) }, approved: { $exists: true },
  }).session(session).lean();
  const byId = new Map(configs.map((config) => [JSON.stringify([config.testId, config.parameterId]), config.approved]));
  const formulas = await Formula.find({
    laboratoryId, _id: { $in: configs.map((config) => config.approved.formula?.formulaId).filter(Boolean) },
  }).session(session).lean();
  const byFormulaId = new Map(formulas.map((formula) => [String(formula._id), formula]));
  let applied = 0;
  for (const row of rows) {
    if (formulasOnly && String(row.value ?? '').trim() !== '') continue;
    const config = byId.get(JSON.stringify([row.bookableTestId, row.parameterDefId || 'primary'])) ||
      (row.parameterDefId === row.bookableTestId ? byId.get(JSON.stringify([row.bookableTestId, 'primary'])) : null);
    const inherited = row.testId && byId.get(JSON.stringify([String(row.testId), 'primary']));
    const result = config?.result || (inherited?.result?.control !== 'calculated' ? inherited?.result : undefined);
    const formula = config?.formula && byFormulaId.get(config.formula.formulaId);
    const version = formula?.versions.find((item) => item.number === config.formula.version && item.approvedAt);
    const active = version && formula.activeVersion === config.formula.version;
    if (formulasOnly && !active) continue;
    const snapshot = row.formulaSnapshot;
    const refreshable = refreshStale && !row.calculationOverride && !row.calculationSourceSelections &&
      (snapshot ? snapshot.disabled || String(snapshot.formulaId) !== String(config?.formula?.formulaId) ||
        snapshot.version !== config?.formula?.version || !isDeepStrictEqual(snapshot.bindings, config?.formula?.bindings)
        : row.resultConfig?.control === 'calculated');
    if (formulasOnly && (snapshot || row.resultConfig) && !refreshable) continue;
    if (!result && !config?.formula) continue;
    applied++;
    row.resultConfig = result;
    row.optional = result ? !result.required : row.optional;
    if (config?.formula || result?.control === 'calculated') {
      row.value = '';
    } else if (result?.control === 'select') {
      const defaultOption = result.options.find((option) => option.isActive && option.value === String(row.value ?? ''));
      setObservedValue(row, { optionIds: defaultOption ? [defaultOption.id] : [] });
    } else {
      row.value = row.value ?? '';
      row.resultDisplay = undefined;
    }
    if (config?.formula) {
      row.formulaSnapshot = { ...config.formula, definition: version?.definition,
        disabled: !version || formula.activeVersion !== config.formula.version };
      if (version && !row.unitSnapshot?.trim()) row.unitSnapshot = version.definition.outputUnit;
    }
  }
  return applied;
}

function setObservedValue(row, input) {
  if (input.value === undefined && input.optionIds === undefined) return;
  if (row.formulaSnapshot || row.resultConfig?.control === 'calculated') {
    throw new ApiError(422, 'Calculated values are written by the server.', ERROR_CODES.INVALID_INPUT);
  }
  const config = row.resultConfig;
  const value = input.value !== undefined && input.value !== null ? String(input.value).trim() : '';
  if (['select', 'radio', 'multi-select'].includes(config?.control)) {
    const ids = input.optionIds ?? (value ? [value] : []);
    const options = ids.map((id) => config.options.find((option) => option.id === id && option.isActive));
    if (options.some((option) => !option) || new Set(ids).size !== ids.length ||
        (config.control !== 'multi-select' && ids.length > 1)) {
      throw new ApiError(422, 'Invalid result option.', ERROR_CODES.INVALID_INPUT);
    }
    row.selectedOptions = options;
    row.value = options.map((option) => option.value).join(', ');
    row.resultDisplay = options.map((option) => option.reportLabel || option.label).join(', ');
    row.resultFlag = options.some((option) => option.interpretation === 'abnormal') ? 'A' : '';
    if (!row.formulaSnapshot && row.calculation !== undefined) row.calculation = undefined;
    return;
  }
  if (input.optionIds !== undefined) throw new ApiError(422, 'This field does not accept option IDs.', ERROR_CODES.INVALID_INPUT);
  if (value && ['numeric', 'integer', 'decimal'].includes(config?.control) &&
      (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value)) ||
      (config.control === 'integer' && !Number.isInteger(Number(value))))) {
    throw new ApiError(422, 'Enter a valid numeric result.', ERROR_CODES.INVALID_INPUT);
  }
  row.value = value;
  row.resultDisplay = config ? value : undefined;
  if (!row.formulaSnapshot && row.calculation !== undefined) row.calculation = undefined;
}

function recalculate(report) {
  const results = calculateReport(report);
  for (const row of report.items) {
    const result = row._id != null || row.reportItemId != null
      ? results.get(String(row._id ?? row.reportItemId))
      : undefined;
    if (result && row.formulaSnapshot) {
      const { overrideInputSignature, ...calculation } = result;
      if (overrideInputSignature !== undefined) {
        row.calculationOverride = { ...row.calculationOverride, inputSignature: overrideInputSignature };
      }
      row.calculation = calculation;
      row.value = result.value != null ? String(result.value) : '';
      row.resultDisplay = row.value;
    } else if (!row.formulaSnapshot) {
      if (row.calculation !== undefined) row.calculation = undefined;
      if (row.resultConfig?.control && !['select', 'radio', 'multi-select'].includes(row.resultConfig.control)) {
        row.resultDisplay = row.value != null ? String(row.value) : '';
      } else if (!row.resultConfig) {
        row.resultDisplay = undefined;
      }
    }
    if (!['select', 'radio', 'multi-select'].includes(row.resultConfig?.control)) {
      row.resultFlag = row.abnormalSettingsSnapshot?.enabled === false || ['qualitative', 'document', 'multiline'].includes(row.inputType) && row.referenceBounds ? '' : getResultFlag(row.value, row.rangeSnapshot, row.alertableSnapshot, report.patientSnapshot?.gender, row.unitSnapshot, row.referenceBounds);
    }
    if (row.referenceRangeReview != null) {
      const classified = row.abnormalSettingsSnapshot?.enabled !== false && row.alertableSnapshot !== false &&
        row.referenceBounds && !['qualitative', 'document', 'multiline'].includes(row.inputType) && Number.isFinite(numberFrom(row.value)) &&
        !['select', 'radio', 'multi-select'].includes(row.resultConfig?.control);
      row.abnormalClassification = classified
        ? ({ H: 'HIGH', L: 'LOW' }[row.resultFlag] || 'NORMAL')
        : 'NOT_EVALUATED';
    }
    row.isOutOfRange = Boolean(row.resultFlag);
  }
}

async function getFormulaPreviews(laboratoryId, rows) {
  const candidates = rows.filter((row) => !row.formulaSnapshot && row.testNameSnapshot);
  if (!candidates.length) return {};
  const records = await Formula.find({
    $or: [{ laboratoryId, 'versions.0': { $exists: true } },
      { laboratoryId: null, status: 'draft', approvalStatus: 'pending', isActive: false, expression: { $type: 'string' } }],
  }).lean();
  const configurations = await ParameterConfiguration.find({ laboratoryId,
    testId: { $in: candidates.map((row) => row.bookableTestId).filter(Boolean) },
  }).lean();
  const { adaptFormula } = require('./labSeed.service');
  const byKey = new Map();
  for (const record of records) {
    const version = record.versions?.find((item) => item.number === record.activeVersion) || record.versions?.at(-1);
    const seed = version ? null : adaptFormula(record);
    const key = seed?.key || record.key;
    if (!byKey.has(key) || record.laboratoryId) {
      byKey.set(key, { record, key, version, definition: version?.definition || seed.definition });
    }
  }
  const entries = [...byKey.values()];
  const previews = {};
  const recordsById = new Map(records.map((record) => [String(record._id), record]));
  for (const row of candidates) {
    const config = configurations.find((item) => item.testId === row.bookableTestId &&
      item.parameterId === (row.parameterDefId || 'primary'));
    const binding = config?.approved?.formula;
    const assigned = binding && recordsById.get(String(binding.formulaId));
    const approved = assigned?.versions.find((version) => version.number === binding.version && version.approvedAt);
    if (approved && assigned.activeVersion === binding.version && !row.resultConfig && !String(row.value ?? '').trim()) {
      previews[String(row._id)] = { canApply: true, formulaId: String(assigned._id),
        version: approved.number, definition: approved.definition };
      continue;
    }
    const match = matchFormulaTarget(row.testNameSnapshot, entries);
    if (!match) continue;
    const { record, version, definition } = match;
    const active = version?.approvedAt && version.number === record.activeVersion;
    const assignmentMessage = !active ? 'Approve and enable this formula in Formula Management.'
      : !config?.draft?.formula ? 'Assign this formula to this parameter and approve the configuration.'
      : !config.approved?.formula ? 'The formula assignment is saved as a draft and needs approval.'
      : row.value?.trim() ? 'This draft already has a manual result. Use a new booking to test calculation.'
      : 'The current formula assignment has not loaded into this report. Reopen Result Entry.';
    previews[String(row._id)] = { formulaId: String(record._id), version: version?.number || 1,
      definition, pendingAssignment: true, assignmentMessage,
      testId: row.bookableTestId, parameterId: row.parameterDefId, category: row.categorySnapshot };
  }
  return previews;
}

module.exports = { getFormulaPreviews, snapshotConfigurations, setObservedValue, recalculate };
