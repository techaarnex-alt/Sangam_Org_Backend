const mongoose = require('mongoose');
const Test = require('../models/Test');

const shortNameOf = (value) => typeof value === 'string' ? value.trim() : '';
const codeOf = (value) => shortNameOf(value).toUpperCase();
const idOf = (test) => String(test?.id || test?._id || '');
const testsOf = (group) => Array.isArray(group.tests) ? group.tests : [];

async function loadShortNameMasters(laboratoryId, entries, session = null) {
  const ids = [...new Set(entries.map(idOf).filter((id) => mongoose.isValidObjectId(id)))];
  if (!laboratoryId || !ids.length) return new Map();

  const labId = String(laboratoryId);
  // Imported masters can have string IDs. Use the native collection to preserve BSON types.
  const masters = await Test.collection.find({
    laboratoryId: { $in: [new mongoose.Types.ObjectId(labId), labId] },
    _id: { $in: [...ids, ...ids.map((id) => new mongoose.Types.ObjectId(id))] },
  }, { projection: { code: 1, testCode: 1, shortName: 1, laboratoryId: 1 }, session: session || undefined }).toArray();
  const byId = new Map();
  for (const master of masters) {
    const id = String(master._id);
    byId.set(id, byId.has(id) ? null : master);
  }
  return byId;
}

function matchingShortNameMaster(test, masters) {
  const code = codeOf(test.code || test.testCode);
  const master = masters.get(idOf(test));
  return code && master && [master.code, master.testCode].some((value) => codeOf(value) === code)
    ? master
    : null;
}

function resolvedShortName(group, test, masters) {
  const masterName = shortNameOf(matchingShortNameMaster(test, masters)?.shortName);
  const catalogueName = shortNameOf(test.shortName);
  // The parent group owns embedded rows. Imported rows can retain an old lab ID.
  return group.laboratoryId ? catalogueName || masterName : masterName || catalogueName;
}

async function withCatalogueShortNames(laboratoryId, groups) {
  const entriesNeedingLookup = groups.flatMap((group) =>
    testsOf(group).filter((test) => !group.laboratoryId || !shortNameOf(test?.shortName))
  );
  const masters = await loadShortNameMasters(laboratoryId, entriesNeedingLookup);
  return groups.map((group) => ({
    ...group,
    tests: testsOf(group).map((test) => test && typeof test === 'object'
      ? { ...test, laboratoryId: group.laboratoryId || null, shortName: resolvedShortName(group, test, masters) }
      : test),
  }));
}

async function saveMasterShortName(master, shortName, session) {
  const result = await Test.collection.updateOne(
    { _id: master._id, laboratoryId: master.laboratoryId },
    { $set: { shortName } },
    { session }
  );
  if (result.matchedCount !== 1) throw new Error('The linked test changed during the short name update.');
  return result;
}

module.exports = { shortNameOf, loadShortNameMasters, matchingShortNameMaster, resolvedShortName, withCatalogueShortNames, saveMasterShortName };
