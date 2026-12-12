const mongoose = require('mongoose');
const Test = require('../models/Test');
const { normalizeUnit } = require('../utils/formulaUnits');
const { normalizeClinicalName } = require('../utils/formulaDependency');

const referenceId = (value) => String(value?.$oid || value || '');
const parameterId = (parameter) => referenceId(parameter?.id || parameter?._id);

function resolveParameterUnit(unit, masterUnit) {
  return typeof unit === 'string' && unit.trim() ? unit.trim() : (typeof masterUnit === 'string' ? masterUnit.trim() : '');
}

function resolveParameterRange(param, master, unitSnapshot, fallbackRange = '', { preserveStructure = false } = {}) {
  const readRange = (record) => {
    if (preserveStructure && Array.isArray(record?.referenceRanges) && record.referenceRanges.length) return record.referenceRanges;
    const range = record?.referenceRange || record?.range;
    if (preserveStructure && range && typeof range === 'object') return range;
    return typeof range === 'string' ? range.trim() : '';
  };
  const direct = readRange(param);
  if (direct) return direct;
  const masterRange = readRange(master);
  if (masterRange) {
    const masterUnit = String(master?.unit || '').trim();
    if (!unitSnapshot || !masterUnit || normalizeUnit(unitSnapshot) === normalizeUnit(masterUnit)) {
      return masterRange;
    }
  }
  return preserveStructure && fallbackRange && typeof fallbackRange === 'object'
    ? fallbackRange
    : typeof fallbackRange === 'string' ? fallbackRange.trim() : '';
}

async function loadLinkedMasters(laboratoryId, references, session = null) {
  const ids = [...new Set(references.map(referenceId).filter((id) => mongoose.isValidObjectId(id)))];
  if (!ids.length) return new Map();
  const records = await Test.find({
    _id: { $in: ids },
    $or: [{ laboratoryId }, { laboratoryId: null }],
  }).session(session).lean();
  const byId = new Map(records.map((record) => [String(record._id), record]));
  const missingIds = ids.filter((id) => !byId.has(id));
  if (laboratoryId && missingIds.length) {
    const labId = String(laboratoryId);
    const imported = await Test.collection.find({
      _id: { $in: missingIds },
      laboratoryId: { $in: [new mongoose.Types.ObjectId(labId), labId] },
    }, { session: session || undefined }).toArray();
    for (const record of imported) byId.set(String(record._id), record);
  }
  return byId;
}

async function loadMastersByName(laboratoryId, names = [], session = null) {
  const cleanNames = [...new Set(names.map((n) => normalizeClinicalName(n)).filter(Boolean))];
  if (!cleanNames.length) return new Map();
  const records = await Test.find({
    $or: [{ laboratoryId }, { laboratoryId: null }, { laboratoryId: { $exists: false } }],
    isActive: { $ne: false },
  }).session(session).lean();

  const grouped = new Map();
  for (const record of records) {
    const key = normalizeClinicalName(record.name || record.investigation);
    if (!key || !cleanNames.includes(key)) continue;
    const list = grouped.get(key) || [];
    list.push(record);
    grouped.set(key, list);
  }
  return grouped;
}

function findUniqueMasterForParam(byNameMap, paramName, categoryName = '', currentUnit = '') {
  const key = normalizeClinicalName(paramName);
  const candidates = byNameMap.get(key) || [];
  if (!candidates.length) return null;

  const sameCat = categoryName
    ? candidates.filter((c) => String(c.category || '').trim().toLowerCase() === String(categoryName).trim().toLowerCase())
    : [];
  const pool = sameCat.length ? sameCat : candidates;

  const unitCompatible = currentUnit
    ? pool.filter((c) => !c.unit || normalizeUnit(c.unit) === normalizeUnit(currentUnit))
    : pool;
  if (unitCompatible.length === 1) return unitCompatible[0];
  if (pool.length === 1 && !currentUnit) return pool[0];
  return null;
}

async function withEffectiveParameterUnits(laboratoryId, parameters, session = null) {
  const masters = await loadLinkedMasters(laboratoryId, parameters.map((parameter) => parameter.testId), session);
  return parameters.map((parameter) => {
    const master = masters.get(referenceId(parameter.testId));
    const unit = resolveParameterUnit(parameter.unit, master?.unit);
    return {
      ...parameter,
      unit,
      referenceRange: resolveParameterRange(parameter, master, unit, parameter.referenceRange),
    };
  });
}

module.exports = {
  referenceId,
  parameterId,
  loadLinkedMasters,
  loadMastersByName,
  findUniqueMasterForParam,
  resolveParameterUnit,
  resolveParameterRange,
  withEffectiveParameterUnits,
};
