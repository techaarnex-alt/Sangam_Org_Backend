const NUMBER = '[-+]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|[-+]?\\.\\d+';
const numeric = new RegExp('^(?:' + NUMBER + ')$');
const unitSuffix = '(?:\\s*(%|[a-zµμ][a-z0-9µμ/^²³.-]*))?';
const interval = new RegExp('^(' + NUMBER + ')\\s*(?:[-–—]|to)\\s*(' + NUMBER + ')' + unitSuffix + '$', 'i');
const threshold = new RegExp('^(<=|>=|<|>|≤|≥|below|above)\\s*(' + NUMBER + ')' + unitSuffix + '$', 'i');
const numberFrom = (value) => {
  const text = String(value ?? '').trim().replace(/\u2212/g, '-');
  return numeric.test(text) ? Number(text.replace(/,/g, '')) : null;
};

const qualitativeOptions = (range, inputType) => {
  const text = String(range ?? '').trim().toLowerCase();
  if (/^(?:non[- ]reactive|reactive)(?:\s*\/\s*(?:non[- ]reactive|reactive))?$/.test(text)) {
    return ['Non-reactive', 'Reactive'];
  }
  if (/^(?:negative|positive)(?:\s*\/\s*(?:negative|positive))?$/.test(text) ||
      /^positive\s+[\u2013\u2014-].*\/\s*negative$/.test(text) || (!text && inputType === 'qualitative')) {
    return ['Negative', 'Positive'];
  }
  return [];
};

function selectReferenceRange(range, gender) {
  const text = typeof range === 'string' ? range.trim() : '';
  if (!/^(male|female|m|f|all|common)\s*:/i.test(text)) return text;
  const sections = [...text.matchAll(/(?:^|[;·\n])\s*(male|female|m|f|all|common)\s*:\s*([^;·\n]+)/gi)];
  const sex = String(gender ?? '').trim().toLowerCase();
  const specific = sections.filter(([, label]) => ['male', 'female'].includes(sex) &&
    [sex, sex[0]].includes(label.toLowerCase()));
  const matches = specific.length ? specific : sections.filter(([, label]) => /^(all|common)$/i.test(label));
  return matches.length === 1 ? matches[0][2].trim() : '';
}

function parseReferenceRange(range, gender, unit) {
  const text = selectReferenceRange(range, gender).replace(/\u2212/g, '-');
  const normalizedUnit = (value) => String(value ?? '').trim().toLowerCase().replace(/μ/g, 'µ');
  const matchesUnit = (suffix) => !suffix || normalizedUnit(suffix) === normalizedUnit(unit);
  const bounds = text.match(interval);
  if (bounds) {
    const low = numberFrom(bounds[1]);
    const high = numberFrom(bounds[2]);
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > high || !matchesUnit(bounds[3])) return null;
    return { low, high, includeLow: true, includeHigh: true };
  }
  const limit = text.match(threshold);
  if (!limit || !matchesUnit(limit[3])) return null;
  const operator = limit[1].toLowerCase();
  const boundary = numberFrom(limit[2]);
  if (!Number.isFinite(boundary)) return null;
  if (['<', '<=', '≤', 'below'].includes(operator)) {
    return { high: boundary, includeHigh: operator === '<=' || operator === '≤' };
  }
  return { low: boundary, includeLow: operator === '>=' || operator === '≥' };
}

function getResultFlag(value, range, alertable = true, gender, unit, appliedBounds) {
  if (alertable === false) return '';
  const reference = selectReferenceRange(range, gender);
  const qualitative = qualitativeOptions(reference);
  if (appliedBounds == null && qualitative.length) {
    const normalize = (text) => String(text ?? '').trim().toLowerCase().replace(/non[ -]reactive/g, 'non-reactive');
    const expected = normalize(reference);
    const observed = normalize(value);
    return qualitative.some((option) => normalize(option) === expected) &&
      qualitative.some((option) => normalize(option) === observed) && observed !== expected ? 'A' : '';
  }

  const observed = numberFrom(value);
  if (!Number.isFinite(observed)) return '';
  const bounds = appliedBounds === undefined ? parseReferenceRange(range, gender, unit) : appliedBounds;
  if (!bounds) return '';
  if (bounds.low != null && (observed < bounds.low || observed === bounds.low && bounds.includeLow === false)) return 'L';
  if (bounds.high != null && (observed > bounds.high || observed === bounds.high && bounds.includeHigh === false)) return 'H';
  return '';
}

const checkOutOfRange = (...args) => Boolean(getResultFlag(...args));

module.exports = { numberFrom, getResultFlag, qualitativeOptions, parseReferenceRange, selectReferenceRange, checkOutOfRange };
