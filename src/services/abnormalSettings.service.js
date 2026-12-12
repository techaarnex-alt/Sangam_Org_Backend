const Config = require('../models/ParameterConfiguration');

const defaults = Object.freeze({
  enabled: true, highLabel: 'H', lowLabel: 'L', highColor: '#b91c1c', lowColor: '#1d4ed8',
  showEntry: true, showPreview: true, showFinal: true, position: 'after',
  fontFamily: 'Arial Black', fontWeight: 900, bold: true, resultColor: '#000000',
  flagColor: '#000000', fontSize: null, highlight: false, highlightTestName: false, formatValue: true, formatFlag: true,
});
const keyFor = (laboratoryId) => ({ laboratoryId, testId: '__laboratory__', parameterId: '__abnormal_results__' });

async function getAbnormalSettings(laboratoryId, session = null) {
  const record = await Config.findOne(keyFor(laboratoryId)).session(session).lean();
  return { ...defaults, ...record?.approved?.settings, version: record?.approved?.version || 0 };
}
module.exports = { defaults, keyFor, getAbnormalSettings };
