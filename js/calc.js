// Pure timesheet logic: no DOM, no database. Shared by the UI, the export and the tests.
//
// Conventions:
//   - Dates are 'YYYY-MM-DD' strings. They sort and compare correctly as strings.
//   - Durations are integer minutes, so rounding never drifts.
//   - Weekdays use JS numbering: 0 = Sunday ... 6 = Saturday.

const DAY_MS = 86400000;

export const pad = (n) => String(n).padStart(2, '0');

// Date arithmetic runs in UTC, so daylight-saving changes can't shift a day.
export const toDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
export const toISO = (dt) => dt.toISOString().slice(0, 10);
export const addDays = (s, n) => toISO(new Date(toDate(s).getTime() + n * DAY_MS));
export const weekday = (s) => toDate(s).getUTCDay();
export const todayISO = (now = new Date()) =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const minDate = (a, b) => (a < b ? a : b);
export const maxDate = (a, b) => (a > b ? a : b);

export function* eachDay(from, to) {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

// ---------- Ranges (inclusive {from, to}) ----------

export function weekRange(date, weekStart = 1) {
  const offset = (weekday(date) - weekStart + 7) % 7;
  const from = addDays(date, -offset);
  return { from, to: addDays(from, 6) };
}

export function monthRange(date) {
  const [y, m] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
}

export function yearRange(date) {
  const y = date.slice(0, 4);
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/** Move an anchor date by one period in direction dir (+1 / -1). */
export function shiftAnchor(kind, date, dir) {
  if (kind === 'week') return addDays(date, 7 * dir);
  const [y, m] = date.split('-').map(Number);
  if (kind === 'month') {
    const dt = new Date(Date.UTC(y, m - 1 + dir, 1));
    return toISO(dt);
  }
  if (kind === 'year') return `${y + dir}-01-01`;
  return date;
}

// ---------- Times ----------

export const parseHM = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};
export const minsToHM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** '13:05' → '1:05 pm' (12-hour clock for display; times are stored as 24-hour 'HH:MM'). */
export function fmtTime(hm) {
  if (!/^\d{2}:\d{2}$/.test(hm || '')) return hm || '';
  const [h, m] = hm.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
}

export function entryMinutes(e) {
  return parseHM(e.end) - parseHM(e.start) - (Number(e.breakMins) || 0);
}

/** Returns an error message, or null if the entry is valid. */
export function validateEntry(e) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) return 'Pick a date.';
  if (!/^\d{2}:\d{2}$/.test(e.start || '')) return 'Enter a start time.';
  if (!/^\d{2}:\d{2}$/.test(e.end || '')) return 'Enter an end time.';
  const brk = Number(e.breakMins) || 0;
  if (brk < 0 || !Number.isInteger(brk)) return 'Break must be a whole number of minutes.';
  if (parseHM(e.end) <= parseHM(e.start)) return 'End time must be after start time.';
  if (entryMinutes(e) <= 0) return 'Break is longer than the time worked.';
  return null;
}

// ---------- Targets ----------

export const DAY_OFF_TYPES = { holiday: 'Holiday', sick: 'Sick', bank: 'Bank holiday' };

export function sortRules(rules) {
  return [...rules].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

/** The rule in force on `date` (the latest rule whose `from` <= date). Rules must be sorted. */
export function ruleFor(date, sortedRules) {
  let found = null;
  for (const r of sortedRules) {
    if (r.from <= date) found = r;
    else break;
  }
  return found;
}

export function perDayTarget(rule) {
  if (!rule || !rule.workDays.length) return 0;
  return Math.round((rule.hoursPerWeek * 60) / rule.workDays.length);
}

/** Target minutes for one day. offDays: Map/Set of dates marked off. */
export function dayTarget(date, sortedRules, offDays) {
  if (offDays.has(date)) return 0;
  const rule = ruleFor(date, sortedRules);
  if (!rule || !rule.workDays.includes(weekday(date))) return 0;
  return perDayTarget(rule);
}

// ---------- Model ----------

/**
 * Builds a query object over the data.
 * config: { rules: [{from, hoursPerWeek, workDays}], openingDate, openingBalanceMins, weekStart }
 */
export function makeModel({ entries, daysOff, config }) {
  const rules = sortRules(config.rules || []);
  const off = new Map(daysOff.map((d) => [d.date, d.type]));
  const offNames = new Map(daysOff.filter((d) => d.name).map((d) => [d.date, d.name]));
  const worked = new Map();
  for (const e of entries) worked.set(e.date, (worked.get(e.date) || 0) + entryMinutes(e));

  // Days before the opening date ("tracking started") have no target, so months before she
  // started using the app don't show as hugely under.
  const opening = config.openingDate || '0000-01-01';
  const target = (d) => (d < opening ? 0 : dayTarget(d, rules, off));
  const workedOn = (d) => worked.get(d) || 0;

  /**
   * Totals for a range. Days after `until` (normally today) still count hours worked,
   * but not their target, so a month in progress isn't shown as hugely "under".
   */
  function summarize({ from, to }, until = to) {
    let workedMins = 0, targetMins = 0, targetToDateMins = 0;
    for (const d of eachDay(from, to)) {
      workedMins += workedOn(d);
      const t = target(d);
      targetMins += t;
      if (d <= until) targetToDateMins += t;
    }
    return { workedMins, targetMins, targetToDateMins, diffMins: workedMins - targetToDateMins };
  }

  /** Running balance at the end of `date`, or null if before the opening date. */
  function balanceAt(date) {
    if (date < opening) return null;
    let bal = Number(config.openingBalanceMins) || 0;
    for (const d of eachDay(opening, date)) bal += workedOn(d) - target(d);
    return bal;
  }

  /** The earliest and latest dates with any data, or null if there's none. */
  function dataSpan() {
    const dates = [...worked.keys(), ...off.keys()];
    if (!dates.length) return null;
    dates.sort();
    return { from: dates[0], to: dates[dates.length - 1] };
  }

  /** One row per month of `year` (a 'YYYY' string or a date in that year). */
  function monthly(year, today) {
    const y = String(year).slice(0, 4);
    const rows = [];
    for (let m = 1; m <= 12; m++) {
      const range = monthRange(`${y}-${pad(m)}-01`);
      const future = range.from > today;
      const s = summarize(range, today);
      rows.push({
        ...range,
        month: m,
        future,
        complete: range.to < today,
        beforeStart: range.to < opening,
        ...s,
        balanceMins: future ? null : balanceAt(minDate(range.to, today)),
      });
    }
    return rows;
  }

  const weekStart = config.weekStart ?? 1;
  return { rules, off, offNames, weekStart, opening, target, workedOn, summarize, balanceAt, dataSpan, monthly };
}

// ---------- Formatting / parsing ----------

/** mode 'hm' → "7h 15m", mode 'dec' → "7.25h". signed adds a leading +. */
export function fmtMins(mins, mode = 'hm', signed = false) {
  if (mins == null) return '—';
  const sign = mins < 0 ? '−' : signed && mins > 0 ? '+' : '';
  const a = Math.abs(Math.round(mins));
  if (mode === 'dec') {
    return `${sign}${(a / 60).toFixed(2).replace(/\.?0+$/, '')}h`;
  }
  const h = Math.floor(a / 60), m = a % 60;
  if (!h) return `${sign}${m}m`;
  return `${sign}${h}h${m ? ` ${pad(m)}m` : ''}`;
}

/** Parses "7.5", "-3", "+2:30", "-1h 15m" into minutes. Returns null if invalid. */
export function parseHoursInput(str) {
  const s = String(str).trim().replace('−', '-');
  if (!s) return 0;
  let m;
  if ((m = s.match(/^([+-]?)(\d+):(\d{1,2})$/))) {
    const v = Number(m[2]) * 60 + Number(m[3]);
    return m[1] === '-' ? -v : v;
  }
  if ((m = s.match(/^([+-]?)\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?$/i)) && (m[2] || m[3])) {
    const v = Number(m[2] || 0) * 60 + Number(m[3] || 0);
    return m[1] === '-' ? -v : v;
  }
  if (/^[+-]?\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 60);
  return null;
}

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

export function fmtDate(s, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return toDate(s).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
}
