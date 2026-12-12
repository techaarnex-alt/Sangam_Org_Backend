const { parseReferenceRange, selectReferenceRange, qualitativeOptions, getResultFlag } = require('../utils/referenceRange');

const ageInDays = (age, unit) => age * ({ Days: 1, Months: 365.25 / 12, Years: 365.25 }[unit] ?? NaN);
const ageBounds = (range) => [
  range.minAge == null ? -Infinity : ageInDays(range.minAge, range.ageUnit),
  range.maxAge == null ? Infinity : ageInDays(range.maxAge, range.ageUnit),
];
const normalizeUnit = (unit) => String(unit ?? '').trim().toLowerCase().replace(/μ/g, 'µ');
const priority = (range) => Number(range.gender !== 'All') + Number(range.minAge != null || range.maxAge != null);

function validateRanges(ranges, targetUnit) {
  for (const range of ranges) {
    const [start, end] = ageBounds(range);
    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 && start !== -Infinity || end < 0 || start > end) return 'Minimum age cannot exceed maximum age.';
    if (range.low == null && range.high == null) return 'Provide at least one result boundary.';
    if (range.low != null && range.high != null && (range.low > range.high ||
        range.low === range.high && (!range.includeLow || !range.includeHigh))) return 'Invalid result boundaries.';
    if (range.active && normalizeUnit(range.unit) !== normalizeUnit(targetUnit)) return 'Range unit must match the catalogue parameter.';
  }
  const active = ranges.filter((range) => range.active);
  for (const [index, left] of active.entries()) {
    const [start, end] = ageBounds(left);
    for (const right of active.slice(index + 1)) {
      if (left.gender !== right.gender && left.gender !== 'All' && right.gender !== 'All') continue;
      if (priority(left) !== priority(right)) continue;
      const [otherStart, otherEnd] = ageBounds(right);
      if (start <= otherEnd && otherStart <= end) return 'Overlapping demographic criteria with equal priority.';
    }
  }
  return '';
}

function structuredRange(input, patient, unit) {
  if (typeof input !== 'object' || !input || Array.isArray(input)) return null;
  const gender = String(patient?.gender ?? '').toLowerCase();
  const matching = ['male', 'female'].includes(gender) ? input[gender] ?? input[patient.gender] : undefined;
  const source = matching ?? input.common ?? input.all ?? input;
  if (typeof source === 'string') {
    const bounds = parseReferenceRange(source, patient?.gender, unit);
    return bounds ? { bounds, display: source, review: false } : null;
  }
  const low = source.min ?? source.minimum ?? source.low;
  const high = source.max ?? source.maximum ?? source.high;
  const includeLow = (source.includeLow ?? source.inclusiveMin) !== false;
  const includeHigh = (source.includeHigh ?? source.inclusiveMax) !== false;
  if ((low == null && high == null) || (low != null && !Number.isFinite(low)) ||
      (high != null && !Number.isFinite(high)) ||
      (low != null && high != null && (low > high || low === high && (!includeLow || !includeHigh))) ||
      (source.unit && normalizeUnit(source.unit) !== normalizeUnit(unit))) return null;
  const lower = low == null ? '' : (includeLow ? '≥ ' : '> ') + low;
  const upper = high == null ? '' : (includeHigh ? '≤ ' : '< ') + high;
  const display = typeof source.display === 'string' && source.display.trim()
    ? source.display.trim()
    : [lower, upper].filter(Boolean).join(' and ');
  return { display, bounds: { low, high, includeLow, includeHigh }, review: false };
}

function resolveRange(ranges, patient, unit, legacy) {
  if (!ranges?.length && Array.isArray(legacy) && legacy.length) {
    const converted = legacy.map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const gender = { male: 'Male', female: 'Female', all: 'All', common: 'All' }[String(entry.gender ?? 'all').toLowerCase()];
      const value = structuredRange(entry, patient, unit);
      if (!gender || !value || (entry.minAge != null && !Number.isFinite(entry.minAge)) ||
          (entry.maxAge != null && !Number.isFinite(entry.maxAge))) return null;
      return { ...entry, ...value.bounds, gender, ageUnit: entry.ageUnit ?? 'Years',
        unit: entry.unit ?? unit, display: value.display, active: entry.active !== false };
    });
    if (converted.some((range) => !range)) return { display: '', bounds: null, review: true };
    if (validateRanges(converted, unit)) return { display: '', bounds: null, review: true };
    return resolveRange(converted, patient, unit, '');
  }
  if (!ranges?.length) {
    const structured = structuredRange(legacy, patient, unit);
    if (structured) return structured;
    const display = selectReferenceRange(legacy, patient?.gender);
    const bounds = parseReferenceRange(display, null, unit);
    const qualitative = qualitativeOptions(display).length || /^(?:not )?detected$/i.test(display);
    return { display, bounds, review: !bounds && !qualitative };
  }
  const age = patient?.age == null ? NaN : ageInDays(patient.age, patient.ageUnit || 'Years');
  const matches = ranges.filter((range) => {
    if (!range.active || range.gender !== 'All' && range.gender !== patient?.gender) return false;
    if (range.minAge == null && range.maxAge == null) return true;
    const [start, end] = ageBounds(range);
    return Number.isFinite(age) && age >= start && age <= end;
  }).sort((left, right) => priority(right) - priority(left));
  const selected = matches[0];
  if (!selected || matches[1] && priority(selected) === priority(matches[1]) ||
      normalizeUnit(selected.unit) !== normalizeUnit(unit)) return { display: '', bounds: null, review: true };
  const { id, low, high, includeLow, includeHigh, display } = selected;
  return { id, display, bounds: { low, high, includeLow, includeHigh }, review: false };
}

function evaluateRange(ranges, patient, unit, value) {
  const selection = resolveRange(ranges, patient, unit, '');
  return { ...selection, flag: getResultFlag(value, selection.display, true, null, unit, selection.bounds) };
}

module.exports = { validateRanges, resolveRange, evaluateRange };
