const Config = require('../models/ParameterConfiguration');
const Laboratory = require('../models/Laboratory');

const category = '__report_templates__';
const globalTarget = '__laboratory__';
const templateKey = (laboratoryId, testId = globalTarget) => ({ laboratoryId, testId, parameterId: category });

async function loadReportAssets(laboratoryId, session = null) {
  return Laboratory.findById(laboratoryId)
    .select('letterheadAssetUrl watermarkAssetUrl logoAssetUrl signatureAssetUrl authorisedSignatory -_id').session(session).lean();
}

async function loadReportDesign(laboratoryId, items, session = null) {
  const testIds = [...new Set(items.flatMap((row) => [row.bookableTestId, row.testId]).filter(Boolean).map(String))];
  const records = await Config.find({
    laboratoryId, parameterId: category, testId: { $in: [globalTarget, ...testIds] },
    'approved.enabled': true,
  }).select('testId approved').session(session).lean();
  const assets = await loadReportAssets(laboratoryId, session);
  const general = records.find((record) => record.testId === globalTarget)?.approved;
  return {
    version: general?.version ?? 0,
    assets,
    modes: general?.settings?.modes,
    tests: Object.fromEntries(records.filter((record) => record.testId !== globalTarget)
      .map(({ testId, approved }) => [testId, { ...approved.settings, version: approved.version }])),
  };
}

module.exports = { templateKey, loadReportDesign, loadReportAssets };
