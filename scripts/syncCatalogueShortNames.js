const fs = require('node:fs/promises');
const mongoose = require('mongoose');
const { connectDB, disconnectDB } = require('../src/config/db');
const TestGroup = require('../src/models/TestGroup');
const Test = require('../src/models/Test');
const Laboratory = require('../src/models/Laboratory');
const {
  shortNameOf,
  loadShortNameMasters,
  matchingShortNameMaster,
} = require('../src/services/catalogueShortNames.service');

async function preview(laboratoryId, session) {
  const groupQuery = TestGroup.find({ laboratoryId }).select('_id laboratoryId tests').sort({ _id: 1 });
  if (session) groupQuery.session(session);
  const groups = await groupQuery.lean();
  const entries = groups.flatMap((group) => (group.tests || []).filter((test) => test && typeof test === 'object'));
  const masters = await loadShortNameMasters(laboratoryId, entries, session);
  const occurrences = new Map();
  const testId = (test) => String(test.id || test._id || '');
  for (const test of entries) {
    const id = testId(test);
    occurrences.set(id, (occurrences.get(id) || 0) + 1);
  }

  const stats = { totalTests: entries.length, withShortName: 0, withoutShortName: 0, unmatched: 0, conflicts: 0 };
  const changes = [];
  for (const group of groups) {
    (group.tests || []).forEach((test, index) => {
      if (!test || typeof test !== 'object') return;
      const id = testId(test);
      const nested = shortNameOf(test.shortName);
      const master = occurrences.get(id) === 1 ? matchingShortNameMaster(test, masters) : null;
      const flat = shortNameOf(master?.shortName);
      stats[nested || flat ? 'withShortName' : 'withoutShortName']++;
      if (!master) {
        stats.unmatched++;
      } else if (nested && flat && nested !== flat) {
        stats.conflicts++;
      } else if (Boolean(nested) !== Boolean(flat)) {
        const target = nested ? master : test;
        changes.push({
          collection: nested ? 'tests' : 'testgroups',
          groupId: String(group._id),
          testId: id,
          ...(nested ? { masterIdType: typeof master._id === 'string' ? 'string' : 'objectId', masterLabIdType: typeof master.laboratoryId === 'string' ? 'string' : 'objectId' } : {}),
          testCode: test.code || test.testCode,
          path: nested ? 'shortName' : 'tests.' + index + '.shortName',
          before: Object.hasOwn(target, 'shortName') ? { value: target.shortName } : { missing: true },
          after: nested || flat,
        });
      }
    });
  }

  const connection = mongoose.connection;
  const deployment = connection.client.options.srvHost || connection.client.options.hosts.map(String).sort();
  return { database: connection.name, deployment, laboratoryId, stats, changes };
}

async function main() {
  const [laboratoryId, backupFile, mode, ...extra] = process.argv.slice(2);
  if (!/^[a-f\d]{24}$/i.test(laboratoryId || '') || !backupFile || extra.length || ![undefined, '--apply'].includes(mode)) {
    throw new Error('Usage: node scripts/syncCatalogueShortNames.js <laboratoryId> <backup.json> [--apply]');
  }
  await connectDB();
  const labId = laboratoryId.toLowerCase();
  if (!await Laboratory.exists({ _id: labId })) throw new Error('Laboratory not found in the configured database.');

  if (!mode) {
    const plan = await preview(labId);
    await fs.writeFile(backupFile, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ database: plan.database, laboratoryId: labId, ...plan.stats, planned: plan.changes.length, backup: backupFile }));
    return;
  }

  const backup = JSON.parse(await fs.readFile(backupFile, 'utf8'));
  const applied = await mongoose.connection.transaction(async (session) => {
    const current = await preview(labId, session);
    if (JSON.stringify(current) !== JSON.stringify(backup)) {
      throw new Error('The database or records differ from the backup. Generate a new preview before applying.');
    }
    const groupFields = new Map();
    const masterWrites = [];
    for (const change of current.changes) {
      if (change.collection === 'tests') {
        masterWrites.push({ updateOne: {
          filter: {
            _id: change.masterIdType === 'string' ? change.testId : new mongoose.Types.ObjectId(change.testId),
            laboratoryId: change.masterLabIdType === 'string' ? labId : new mongoose.Types.ObjectId(labId),
          },
          update: { $set: { shortName: change.after } },
        } });
      } else {
        if (!groupFields.has(change.groupId)) groupFields.set(change.groupId, {});
        groupFields.get(change.groupId)[change.path] = change.after;
      }
    }
    const groupWrites = [...groupFields].map(([id, fields]) => ({ updateOne: {
      filter: { _id: new mongoose.Types.ObjectId(id), laboratoryId: new mongoose.Types.ObjectId(labId) },
      update: { $set: fields },
    } }));
    for (const [collection, writes] of [[TestGroup.collection, groupWrites], [Test.collection, masterWrites]]) {
      if (!writes.length) continue;
      const result = await collection.bulkWrite(writes, { session });
      if (result.modifiedCount !== writes.length) throw new Error('A planned short name update did not modify its expected record.');
    }
    return current.changes.length;
  });
  console.log(JSON.stringify({ database: backup.database, laboratoryId: labId, synchronized: applied, backup: backupFile }));
}

main()
  .catch((error) => {
    if (mongoose.connection.readyState === 0) {
      console.error('Short name migration stopped:', error.code || error.name);
    } else {
      console.error('Short name migration stopped:', error.message);
    }
    process.exitCode = 1;
  })
  .finally(disconnectDB);
