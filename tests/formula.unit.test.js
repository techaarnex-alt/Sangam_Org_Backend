const test = require('node:test');
const assert = require('node:assert/strict');
const drafts = require('../src/constants/formulaDrafts');
const { calculate } = require('../src/services/formula.service');
const draft = (key) => drafts.find((item) => item.key === key);

test('absolute differentials use booked output units, and global NLR uses unrounded compatible inputs', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const specimenContext = { specimenId: 'fixture', specimenType: 'blood', collectedAt: '2026-01-01T00:00:00Z', method: 'cbc' };
  const observation = (id, service, unit, value) => ({
    _id: id, bookedServiceId: service, bookableTestId: service, parameterDefId: id,
    specimenContext, unitSnapshot: unit, value,
  });
  const rows = [observation('tlc', 'cbc', 'cells/cumm', '8000')];
  const expected = [
    ['anc', 'neutrophil', 60, '4.80'], ['alc', 'lymphocyte', 30, '2.40'],
    ['amc', 'monocyte', 6, '0.48'], ['aec', 'eosinophil', 3, '0.24'], ['abc', 'basophil', 1, '0.08'],
  ];
  const makeOutput = (id, key, service, unit, bindings) => ({
    ...observation(id, service, unit, ''), formulaSnapshot: { definition: draft(key), bindings },
  });
  for (const [key, variable, percent] of expected) {
    rows.push(observation(variable, 'cbc', '%', String(percent)));
    const output = makeOutput(key, key, 'absolute', 'thou/mm³', ['tlc', variable].map((input) =>
      ({ variable: input, parameterId: input, sourceType: 'cross-service', sourceTestId: 'cbc' })));
    rows.push(output);
  }
  rows.find((row) => row._id === 'aec').rangeSnapshot = '0.02–0.50';
  const nlr = makeOutput('nlr', 'nlr', 'nlr-service', '', ['anc', 'alc'].map((key) =>
    ({ variable: key, parameterId: key, sourceType: 'cross-service', sourceTestId: 'absolute' })));
  nlr.formulaSnapshot.outputDecimalPlaces = 2;
  const standalone = makeOutput('aec-standalone', 'aec', 'standalone', 'cells/µL', ['tlc', 'eosinophil'].map((input) =>
    ({ variable: input, parameterId: input, sourceType: 'cross-service', sourceTestId: 'cbc' })));
  standalone.rangeSnapshot = '40–440';
  const report = { items: [nlr, standalone, ...rows] };
  recalculate(report);
  for (const [key, , , value] of expected) assert.equal(rows.find((row) => row._id === key).value, value);
  assert.equal(nlr.value, '2.00');
  assert.equal(standalone.value, '240');
  assert.equal(standalone.rangeSnapshot, '40–440');
  assert.equal(standalone.resultFlag, '');
  assert.equal(rows.find((row) => row._id === 'aec').resultFlag, '');

  const alc = rows.find((row) => row._id === 'alc');
  alc.specimenContext = undefined;
  recalculate(report);
  assert.equal(alc.value, '');
  assert.match(alc.calculation.message, /verified specimen.*tlc/i);
  assert.equal(nlr.value, '');
  alc.specimenContext = specimenContext;
  rows[0].value = '10000';
  recalculate(report);
  for (const [index, value] of ['6.00', '3.00', '0.60', '0.30', '0.10'].entries()) {
    assert.equal(rows.find((row) => row._id === expected[index][0]).value, value);
  }
  assert.equal(nlr.value, '2.00');

  rows[0].unitSnapshot = 'thou/mm³';
  rows[0].value = '8.001';
  rows.find((row) => row._id === 'alc').unitSnapshot = 'cells/µL';
  recalculate(report);
  assert.ok(Math.abs(rows.find((row) => row._id === 'anc').calculation.raw - 4.8006) < 1e-10);
  assert.equal(nlr.value, '2.00');
});

test('cell counts support reciprocal conversion, equivalent spellings, and lab precision', () => {
  const { calculate, convert } = require('../src/services/formula.service');
  for (const unit of ['cells/uL', 'cells/µL', 'cells/cumm', 'cells/mm³']) {
    assert.equal(convert(8, 'thou/mm³', unit, { variable: 'tlc' }), 8000);
    assert.equal(convert(8000, unit, 'thou/mm³', { variable: 'tlc' }), 8);
  }
  const definition = draft('anc');
  const calculated = calculate(definition, { tlc: 8001, neutrophil: 60 },
    { targetUnit: 'thou/mm³', outputDecimalPlaces: 3 });
  assert.equal(calculated.value, '4.801');
  assert.equal(definition.decimalPlaces, 0);
  assert.equal(calculate(definition, { tlc: 8000, neutrophil: 60 },
    { targetUnit: 'mg/dL' }).status, 'INVALID_UNIT');
});

for (const definition of drafts) {
  test(definition.key + ' draft arithmetic', () => {
    const { values, expected } = definition.sample;
    const result = calculate(definition, values);
    assert.equal(result.status, 'CALCULATED', result.message);
    assert.equal(typeof expected === 'number' ? Number(result.value) : result.value, expected);
  });
}
test('missing, zero denominator, and incompatible units are distinct', () => {
  assert.equal(calculate(draft('mcv'), { hct: 0, rbc: '' }).status, 'PENDING_INPUTS');
  assert.equal(calculate(draft('mcv'), { hct: 30, rbc: 0 }).status, 'DIVISION_BY_ZERO');
  assert.equal(calculate(draft('mcv'), { hct: { value: 30, unit: 'g/dL' }, rbc: 4 }).status, 'INVALID_UNIT');
});
test('method cutoffs and approved conversions', () => {
  for (const key of ['ldl', 'vldl']) {
    const calculateTG = (tg) => calculate(draft(key), { tc: 200, hdl: 50, tg }).status;
    assert.equal(calculateTG(399), 'CALCULATED');
    assert.equal(calculateTG(400), 'METHOD_NOT_APPLICABLE');
    assert.equal(calculateTG(401), 'METHOD_NOT_APPLICABLE');
  }
  assert.equal(calculate(draft('egfr'), { creatinine: 0.9, age: 17, female: 0 }).status, 'INVALID_INPUT');
  assert.equal(calculate(draft('uacr'), { albumin: 30, creatinine: { value: 1, unit: 'g/L' } }).raw, 30);
  assert.equal(calculate(draft('anc'), { tlc: { value: 5, unit: 'thou/mm3' }, neutrophil: 20 }).raw, 1000);
});
test('expression grammar rejects arbitrary access and calls', () => {
  for (const expression of ['globalThis.process', 'constructor(1)', 'x;2', 'unknown+1']) {
    assert.equal(calculate({ ...draft('mcv'), expression }, {}).status, 'INVALID_INPUT');
  }
});

test('eGFR category boundaries use the raw filtration estimate', () => {
  for (const [egfr, expected] of [[90, 'G1'], [89.99, 'G2'], [60, 'G2'], [59.99, 'G3a'],
    [45, 'G3a'], [44.99, 'G3b'], [30, 'G3b'], [29.99, 'G4'], [15, 'G4'], [14.99, 'G5']]) {
    assert.equal(calculate(draft('egfr-category'), { egfr }).value, expected);
  }
});

test('result processing uses the configured option ID and stored clinical interpretation', () => {
  const { setObservedValue } = require('../src/services/parameterConfiguration.service');
  const row = { resultConfig: { control: 'select', options: [
    { id: 'neg', value: 'negative', label: 'Negative', reportLabel: 'Absent', isActive: true, interpretation: 'abnormal' },
    { id: 'pos', value: 'positive', label: 'Positive', isActive: false },
  ] } };
  assert.throws(() => setObservedValue(row, { optionIds: ['pos'] }), /Invalid result option/);
  setObservedValue(row, { optionIds: ['neg'] });
  assert.equal(row.value, 'negative');
  assert.equal(row.resultDisplay, 'Absent');
  assert.equal(row.resultFlag, 'A');
});

test('report calculations chain within one booked service and clear on missing input', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const item = (id, unit, value, bookedServiceId = 'booked-1') =>
    ({ _id: id, parameterDefId: id, unitSnapshot: unit, value, bookedServiceId });
  const calculated = (id, unit, key, bindings) => ({
    ...item(id, unit, ''), formulaSnapshot: {
      definition: draft(key), bindings: Object.entries(bindings).map(([variable, parameterId]) => ({ variable, parameterId })),
    },
  });
  const protein = item('protein', 'g/dL', '7.2');
  const albumin = item('albumin', 'g/dL', '4.2');
  const unrelated = item('albumin', 'g/dL', '99', 'booked-2');
  const globulin = calculated('globulin', 'g/dL', 'globulin', { protein: 'protein', albumin: 'albumin' });
  const ratio = calculated('ratio', '', 'ag-ratio', { albumin: 'albumin', globulin: 'globulin' });
  const report = { items: [ratio, unrelated, globulin, albumin, protein] };
  recalculate(report);
  assert.equal(ratio.value, '1.40');
  assert.equal(globulin.value, '3.00');
  albumin.value = '';
  recalculate(report);
  assert.equal(ratio.value, '');
  assert.equal(globulin.calculation.status, 'PENDING_INPUTS');
});

test('RFT and KFT independently calculate BUN using their own Blood Urea parameter IDs', () => {
  const { parameterId, resolveParameterUnit } = require('../src/services/catalogueParameters.service');
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const definition = { ...draft('bun'), expression: 'serumUrea * 0.467',
    dependencies: [{ variable: 'serumUrea', requiredUnit: 'mg/dL' }] };
  const panels = ['rft', 'kft'].map((panel) => {
    const parameter = { id: panel + '-urea', testId: 'shared-master', unit: panel === 'rft' ? '' : ' mg/dl ' };
    const source = { _id: panel + '-input', bookedServiceId: panel, parameterDefId: parameterId(parameter),
      testNameSnapshot: 'Blood Urea', unitSnapshot: resolveParameterUnit(parameter.unit, 'mg/dL'), value: '40' };
    const output = { _id: panel + '-bun', bookedServiceId: panel, unitSnapshot: 'mg/dL', formulaSnapshot: {
      definition, bindings: [{ variable: 'serumUrea', parameterId: parameterId(parameter) }],
    } };
    return { source, output };
  });
  const report = { items: panels.flatMap(({ source, output }) => [source, output]) };
  recalculate(report);
  assert.deepEqual(panels.map(({ output }) => output.value), ['18.68', '18.68']);
  panels[0].source.value = '50';
  recalculate(report);
  assert.deepEqual(panels.map(({ output }) => output.value), ['23.35', '18.68']);
  panels[1].source.unitSnapshot = resolveParameterUnit('g/dL', 'mg/dL');
  recalculate(report);
  assert.equal(panels[1].output.calculation.status, 'INVALID_UNIT');
  assert.match(panels[1].output.calculation.message, /g\/dL.*mg\/dL.*Blood Urea.*kft-urea/);
});

test('unit validation normalizes Unicode without changing concentration scale', () => {
  const { convert } = require('../src/services/formula.service');
  assert.equal(convert(40, ' ｍｇ ∕ ｄＬ ', 'mg/dl', { variable: 'urea' }), 40);
  assert.throws(() => convert(40, 'g/dL', 'mg/dL', { variable: 'urea' }), /actual g\/dL, expected mg\/dL/);
});

test('standalone A/G uses measured inputs without creating report or invoice items', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const specimenContext = { specimenId: 'S1', specimenType: 'serum', collectedAt: '2026-01-01T00:00:00Z', method: 'lab-method' };
  const output = { _id: 'ag', bookedServiceId: 'ag-service', specimenContext,
    formulaSnapshot: { definition: draft('ag-ratio'), bindings: [
      { variable: 'albumin', sourceType: 'master', masterTestId: 'master-albumin' },
      { variable: 'globulin', sourceType: 'master', masterTestId: 'master-globulin' },
    ] } };
  const report = { items: [output], bookedServices: [{ serviceId: 'ag-service', rateSnapshot: 400 }],
    calculationInputs: [
      { _id: 'A', outputItemId: 'ag', variable: 'albumin', value: '4.2', unit: 'g/dL', specimenContext },
      { _id: 'G', outputItemId: 'ag', variable: 'globulin', value: '3.0', unit: 'g/dL', specimenContext },
    ] };
  recalculate(report);
  assert.equal(output.value, '1.40');
  assert.equal(report.items.length, 1);
  assert.equal(report.bookedServices.length, 1);
  report.calculationInputs[0].specimenContext = { ...specimenContext, specimenId: 'S2' };
  recalculate(report);
  assert.equal(output.calculation.status, 'PENDING_INPUTS');
  assert.equal(output.value, '');
});

test('cross-service reuse requires exact specimen and method and flags multiple matches', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const specimenContext = { specimenId: 'S1', specimenType: 'serum', collectedAt: '2026-01-01T00:00:00Z', method: 'lab-method' };
  const source = { _id: 'urea', bookedServiceId: 'kft', testId: 'urea-master', specimenContext, unitSnapshot: 'mg/dL', value: '40' };
  const output = { _id: 'bun', bookedServiceId: 'bun-only', specimenContext,
    formulaSnapshot: { definition: draft('bun'), bindings: [
      { variable: 'urea', sourceType: 'master', masterTestId: 'urea-master' },
    ] } };
  const report = { items: [output, source] };
  recalculate(report);
  assert.equal(output.value, '18.68');
  report.items.push({ ...source, _id: 'urea2', bookedServiceId: 'rft' });
  recalculate(report);
  assert.equal(output.calculation.status, 'AMBIGUOUS_INPUT');
  assert.equal(output.value, '');
  output.calculationSourceSelections = { urea: 'urea' };
  recalculate(report);
  assert.equal(output.value, '18.68');
  output.calculationSourceSelections = {};
  report.items[2].specimenContext = { ...specimenContext, method: 'other' };
  recalculate(report);
  assert.equal(output.value, '18.68');
});

test('recursive cross-service bindings stop a calculation cycle', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const specimenContext = { specimenId: 'S', specimenType: 'serum', collectedAt: '2026-01-01T00:00:00Z', method: 'M' };
  const row = (id, next) => ({ _id: id, bookedServiceId: id, testId: id, unitSnapshot: 'mg/dL', specimenContext,
    formulaSnapshot: { definition: draft('bun'), bindings: [{ variable: 'urea', sourceType: 'master', masterTestId: next }] } });
  const report = { items: [row('first', 'second'), row('second', 'first')] };
  recalculate(report);
  assert.ok(report.items.every((item) => item.calculation.status === 'REVIEW_REQUIRED' && !item.value));
});

test('Sample Collection hydration attaches verified specimen context and resolves unlinked clinical dependencies for ANC-ABC and NLR', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const { hydrateCompatibleSpecimenContexts } = require('../src/utils/specimenResolution');
  const { hasBookedDependency } = require('../src/utils/formulaDependency');

  const item = (id, name, unit, value = '', category = 'Haematology') => ({
    _id: id, bookedServiceId: 'cbc', bookableTestId: 'cbc', parameterDefId: id,
    testNameSnapshot: name, categorySnapshot: category, unitSnapshot: unit, value, testId: null,
  });

  const tlc = item('p-tlc', 'Total Leucocyte Count (TLC)', 'cells/cumm', '8000');
  const neut = item('p-neut', 'Neutrophils', '%', '60');
  const lymph = item('p-lymph', 'Lymphocytes', '%', '30');
  const mono = item('p-mono', 'Monocytes', '%', '6');
  const eos = item('p-eos', 'Eosinophils', '%', '3');
  const baso = item('p-baso', 'Basophils', '%', '1');
  const urineRow = item('p-urine', 'Urine Albumin', 'mg/L', '30', 'Clinical Pathology');

  const masterOut = (id, name, key, deps) => ({
    _id: id, bookedServiceId: 'abs', bookableTestId: 'abs', parameterDefId: id,
    testNameSnapshot: name, categorySnapshot: 'Haematology', unitSnapshot: 'thou/mm³', value: '',
    formulaSnapshot: {
      definition: draft(key),
      bindings: deps.map(([variable, sourceName]) => ({
        variable, sourceType: 'master', masterTestId: 'missing-' + variable, sourceName,
      })),
    },
  });

  const anc = masterOut('p-anc', 'Absolute Neutrophil Count', 'anc', [['tlc', 'Total Leucocyte Count (TLC)'], ['neutrophil', 'Neutrophils']]);
  const alc = masterOut('p-alc', 'Absolute Lymphocyte Count', 'alc', [['tlc', 'Total Leucocyte Count (TLC)'], ['lymphocyte', 'Lymphocytes']]);
  const amc = masterOut('p-amc', 'Absolute Monocyte Count', 'amc', [['tlc', 'Total Leucocyte Count (TLC)'], ['monocyte', 'Monocytes']]);
  const aec = masterOut('p-aec', 'Absolute Eosinophil Count', 'aec', [['tlc', 'Total Leucocyte Count (TLC)'], ['eosinophil', 'Eosinophils']]);
  const abc = masterOut('p-abc', 'Absolute Basophil Count', 'abc', [['tlc', 'Total Leucocyte Count (TLC)'], ['basophil', 'Basophils']]);
  const nlr = {
    _id: 'p-nlr', bookedServiceId: 'nlr-svc', bookableTestId: 'nlr-svc', parameterDefId: 'p-nlr',
    testNameSnapshot: 'NLR', categorySnapshot: 'Haematology', unitSnapshot: '', value: '',
    formulaSnapshot: {
      definition: draft('nlr'),
      outputDecimalPlaces: 2,
      bindings: [
        { variable: 'anc', sourceType: 'master', masterTestId: 'missing-anc', sourceName: 'Absolute Neutrophil Count' },
        { variable: 'alc', sourceType: 'master', masterTestId: 'missing-alc', sourceName: 'Absolute Lymphocyte Count' },
      ],
    },
  };

  const incompleteReport = { reportNumber: 'SD-R-9001', sampleType: 'Blood', collectedOn: '', items: [tlc, anc] };
  assert.equal(hydrateCompatibleSpecimenContexts(incompleteReport, '507f1f77bcf86cd799439011'), false);
  assert.equal(anc.specimenContext, undefined);

  const report = {
    reportNumber: 'SD-R-9002',
    sampleType: 'Blood',
    collectedOn: '02/12/2026',
    createdAt: new Date('2026-12-02T09:30:00.000Z'),
    items: [tlc, neut, lymph, mono, eos, baso, urineRow, anc, alc, amc, aec, abc, nlr],
  };

  assert.equal(hydrateCompatibleSpecimenContexts(report, '507f1f77bcf86cd799439011'), true);
  assert.equal(tlc.specimenContext.specimenId, 'SD-R-9002');
  assert.equal(tlc.specimenContext.specimenType, 'Blood');
  assert.equal(anc.specimenContext.specimenId, 'SD-R-9002');
  assert.equal(urineRow.specimenContext, undefined);

  for (const binding of anc.formulaSnapshot.bindings) {
    const dep = anc.formulaSnapshot.definition.dependencies.find((d) => d.variable === binding.variable);
    assert.equal(hasBookedDependency(report.items, binding, anc, anc.specimenContext, dep), true);
  }

  recalculate(report);
  assert.equal(anc.value, '4.80');
  assert.equal(alc.value, '2.40');
  assert.equal(amc.value, '0.48');
  assert.equal(aec.value, '0.24');
  assert.equal(abc.value, '0.08');
  assert.equal(nlr.value, '2.00');
});

test('recalculate does not poison manual rows when items lack _id and preserves all 19 manual + 6 calculated LFT/KFT/Lipid values, numeric zero, and partial updates', () => {
  const { setObservedValue, recalculate } = require('../src/services/parameterConfiguration.service');
  const { calculateReport } = require('../src/utils/formulaGraph');

  // 1. Items lacking _id must never trigger false "Circular calculation." on String(undefined)
  const unIdedManual = { bookedServiceId: 'lft', parameterDefId: 'tb', testNameSnapshot: 'Total Bilirubin', unitSnapshot: 'mg/dL', value: '' };
  const unIdedCalc = {
    bookedServiceId: 'lft', parameterDefId: 'ib', testNameSnapshot: 'Indirect Bilirubin', unitSnapshot: 'mg/dL', value: '',
    formulaSnapshot: { definition: draft('indirect-bilirubin'), bindings: [{ variable: 'total', parameterId: 'tb' }, { variable: 'direct', parameterId: 'db' }] },
  };
  const unIdedResults = calculateReport({ items: [unIdedManual, unIdedCalc] });
  assert.equal(unIdedResults.size, 1);
  assert.notEqual(unIdedResults.get('undefined')?.message, 'Circular calculation.');

  // 2. Full 25-parameter LFT + KFT + Lipid Profile with distinct IDs, zero, partial updates, and stale poisoning cleanup
  const makeRow = (id, svc, paramId, name, unit, formulaKey = null, bindings = null) => ({
    _id: id,
    bookedServiceId: svc,
    bookableTestId: svc,
    parameterDefId: paramId,
    testNameSnapshot: name,
    unitSnapshot: unit,
    value: '',
    // Simulate legacy poisoned state from prior createReport bug to confirm cleanup
    resultDisplay: '',
    calculation: { status: 'REVIEW_REQUIRED', message: 'Circular calculation.' },
    ...(formulaKey ? { resultConfig: { control: 'calculated', required: true, options: [] }, formulaSnapshot: { definition: draft(formulaKey), bindings } } : {}),
  });

  const rows = [
    makeRow('r-tb', 'lft', 'p-tb', 'Total Bilirubin', 'mg/dL'),
    makeRow('r-db', 'lft', 'p-db', 'Direct Bilirubin', 'mg/dL'),
    makeRow('r-ib', 'lft', 'p-ib', 'Indirect Bilirubin', 'mg/dL', 'indirect-bilirubin', [{ variable: 'total', parameterId: 'p-tb' }, { variable: 'direct', parameterId: 'p-db' }]),
    makeRow('r-alt', 'lft', 'p-alt', 'ALT (SGPT)', 'U/L'),
    makeRow('r-ast', 'lft', 'p-ast', 'AST (SGOT)', 'U/L'),
    makeRow('r-sp', 'lft', 'p-sp', 'Serum Protein', 'g/dL'),
    makeRow('r-alp', 'lft', 'p-alp', 'Alkaline Phosphatase (ALP)', 'U/L'),
    makeRow('r-sa', 'lft', 'p-sa', 'Serum Albumin', 'g/dL'),
    makeRow('r-glob', 'lft', 'p-glob', 'Globulin', 'g/dL', 'globulin', [{ variable: 'protein', parameterId: 'p-sp' }, { variable: 'albumin', parameterId: 'p-sa' }]),
    makeRow('r-ag', 'lft', 'p-ag', 'A/G Ratio', 'ratio', 'ag-ratio', [{ variable: 'albumin', parameterId: 'p-sa' }, { variable: 'globulin', parameterId: 'p-glob' }]),
    makeRow('r-bun', 'kft', 'p-bun', 'Blood Urea Nitrogen (BUN)', 'mg/dL', 'bun', [{ variable: 'urea', parameterId: 'p-urea' }]),
    makeRow('r-urea', 'kft', 'p-urea', 'Blood Urea', 'mg/dL'),
    makeRow('r-creat', 'kft', 'p-creat', 'Serum Creatinine', 'mg/dL'),
    makeRow('r-ua', 'kft', 'p-ua', 'Uric Acid, Serum', 'mg/dL'),
    makeRow('r-tp', 'kft', 'p-tp', 'Total Protein', 'g/dL'),
    makeRow('r-alb2', 'kft', 'p-alb2', 'Albumin', 'g/dL'),
    makeRow('r-na', 'kft', 'p-na', 'Sodium', 'mEq/L'),
    makeRow('r-k', 'kft', 'p-k', 'Potassium', 'mEq/L'),
    makeRow('r-ca', 'kft', 'p-ca', 'Calcium, Total', 'mg/dL'),
    makeRow('r-tc', 'lipid', 'p-tc', 'Total Cholesterol', 'mg/dL'),
    makeRow('r-tg', 'lipid', 'p-tg', 'Triglycerides', 'mg/dL'),
    makeRow('r-hdl', 'lipid', 'p-hdl', 'HDL Cholesterol', 'mg/dL'),
    makeRow('r-ldl', 'lipid', 'p-ldl', 'LDL Cholesterol, Direct', 'mg/dL'),
    makeRow('r-vldl', 'lipid', 'p-vldl', 'VLDL Cholesterol', 'mg/dL', 'vldl', [{ variable: 'tg', parameterId: 'p-tg' }]),
    makeRow('r-nhdl', 'lipid', 'p-nhdl', 'Non-HDL Cholesterol', 'mg/dL', 'non-hdl', [{ variable: 'tc', parameterId: 'p-tc' }, { variable: 'hdl', parameterId: 'p-hdl' }]),
  ];

  const inputs = [
    ['r-creat', '1.0'], ['r-urea', '40'], ['r-tb', '1.2'], ['r-db', '0.3'], ['r-ua', '5.5'],
    ['r-alt', '30'], ['r-ast', '36'], ['r-sp', '7.2'], ['r-tp', '7.2'], ['r-sa', '4.2'],
    ['r-alb2', '4.2'], ['r-alp', '90'], ['r-tc', '200'], ['r-tg', '150'], ['r-hdl', '50'],
    ['r-ldl', '120'], ['r-na', '140'], ['r-k', '4.2'], ['r-ca', '9.5'],
  ];

  const report = { patientSnapshot: { gender: 'Male' }, items: rows };
  for (const [id, val] of inputs) {
    setObservedValue(rows.find((r) => r._id === id), { value: val });
  }
  recalculate(report);

  for (const [id, val] of inputs) {
    const row = rows.find((r) => r._id === id);
    assert.equal(row.value, val);
    assert.equal(row.resultDisplay, undefined);
    assert.equal(row.calculation, undefined);
  }
  assert.equal(rows.find((r) => r._id === 'r-ib').value, '0.90');
  assert.equal(rows.find((r) => r._id === 'r-glob').value, '3.00');
  assert.equal(rows.find((r) => r._id === 'r-ag').value, '1.40');
  assert.equal(rows.find((r) => r._id === 'r-bun').value, '18.68');
  assert.equal(rows.find((r) => r._id === 'r-vldl').value, '30.00');
  assert.equal(rows.find((r) => r._id === 'r-nhdl').value, '150.00');

  // Numeric zero is treated as valid observed result, and partial updates keep unrelated rows intact
  setObservedValue(rows.find((r) => r._id === 'r-db'), { value: 0 });
  recalculate(report);
  assert.equal(rows.find((r) => r._id === 'r-db').value, '0');
  assert.equal(rows.find((r) => r._id === 'r-ib').value, '1.20');
  assert.equal(rows.find((r) => r._id === 'r-creat').value, '1.0');
});
