import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeModel, monthRange, weekRange, shiftAnchor, entryMinutes, validateEntry,
  parseHoursInput, fmtMins, dayTarget, sortRules, fmtTime,
} from '../js/calc.js';

const TUE_FRI_22 = { from: '2000-01-01', hoursPerWeek: 22, workDays: [2, 3, 4, 5] };
const cfg = (over = {}) => ({
  rules: [TUE_FRI_22], openingDate: '2026-05-01', openingBalanceMins: 0, weekStart: 1, ...over,
});
const entry = (date, start, end, breakMins = 0) => ({ date, start, end, breakMins });

test('Tue–Fri at 22h is 5.5h (330 mins) per working day', () => {
  const rules = sortRules([TUE_FRI_22]);
  const off = new Map();
  assert.equal(dayTarget('2026-05-05', rules, off), 330); // Tue
  assert.equal(dayTarget('2026-05-04', rules, off), 0);   // Mon
  assert.equal(dayTarget('2026-05-09', rules, off), 0);   // Sat
});

test('May 2026 target: 17 Tue–Fri days = 93.5h', () => {
  const m = makeModel({ entries: [], daysOff: [], config: cfg() });
  assert.equal(m.summarize(monthRange('2026-05-01')).targetMins, 17 * 330);
});

test('a week spanning two months splits its target by day', () => {
  const m = makeModel({ entries: [], daysOff: [], config: cfg() });
  const wk = weekRange('2026-07-01', 1);
  assert.deepEqual(wk, { from: '2026-06-29', to: '2026-07-05' });
  assert.equal(m.summarize(wk).targetMins, 1320);
  assert.equal(m.summarize({ from: '2026-06-29', to: '2026-06-30' }).targetMins, 330);
  assert.equal(m.summarize({ from: '2026-07-01', to: '2026-07-05' }).targetMins, 990);
});

test('a day off zeroes that day\'s target', () => {
  const m = makeModel({ entries: [], daysOff: [{ date: '2026-05-06', type: 'holiday' }], config: cfg() });
  assert.equal(m.summarize(monthRange('2026-05-01')).targetMins, 16 * 330);
});

test('weekend and Monday work counts as worked, without adding target', () => {
  const entries = [entry('2026-05-09', '10:00', '14:00'), entry('2026-05-04', '09:00', '10:30')];
  const m = makeModel({ entries, daysOff: [], config: cfg() });
  const s = m.summarize(weekRange('2026-05-04', 1));
  assert.equal(s.workedMins, 240 + 90);
  assert.equal(s.targetMins, 1320);
  assert.equal(s.diffMins, 330 - 1320);
});

test('a mid-month rule change only affects days from its start date', () => {
  const rules = [TUE_FRI_22, { from: '2026-05-15', hoursPerWeek: 25, workDays: [1, 2, 3, 4, 5] }];
  const m = makeModel({ entries: [], daysOff: [], config: cfg({ rules }) });
  // Before the 15th: 1, 5, 6, 7, 8, 12, 13, 14 (8 Tue–Fri days at 330).
  // From the 15th: 15, 18–22, 25–29 (11 Mon–Fri days at 300).
  assert.equal(m.summarize(monthRange('2026-05-01')).targetMins, 8 * 330 + 11 * 300);
});

test('target to date ignores future days, but worked hours are all counted', () => {
  const m = makeModel({ entries: [entry('2026-05-20', '09:00', '10:00')], daysOff: [], config: cfg() });
  const s = m.summarize(monthRange('2026-05-01'), '2026-05-10');
  assert.equal(s.targetToDateMins, 5 * 330); // 1, 5, 6, 7, 8
  assert.equal(s.targetMins, 17 * 330);
  assert.equal(s.workedMins, 60);
});

test('running balance starts from the opening balance and date', () => {
  const entries = [entry('2026-05-05', '09:00', '15:30', 30), entry('2026-04-28', '09:00', '17:00')];
  const m = makeModel({ entries, daysOff: [], config: cfg({ openingBalanceMins: 60 }) });
  // Fri 1 May: -330. Tue 5 May: 360 - 330 = +30. Entries before the opening date are ignored.
  assert.equal(m.balanceAt('2026-05-05'), 60 - 330 + 30);
  assert.equal(m.balanceAt('2026-04-30'), null);
});

test('the monthly breakdown carries the balance and blanks out future months', () => {
  const m = makeModel({ entries: [], daysOff: [], config: cfg() });
  const rows = m.monthly('2026', '2026-06-10');
  assert.equal(rows[4].balanceMins, -17 * 330); // end of May
  assert.equal(rows[4].complete, true);
  assert.equal(rows[5].complete, false); // June is in progress
  assert.equal(rows[6].future, true);
  assert.equal(rows[6].balanceMins, null);
  assert.equal(rows[3].balanceMins, null); // April is before the opening date
});

test('the "over in May, so under in April" story nets to zero', () => {
  // April: 7h under target. May: 7h over. Entries of up to 10h each, one per day.
  const m0 = makeModel({ entries: [], daysOff: [], config: cfg({ openingDate: '2026-04-01' }) });
  const aprT = m0.summarize(monthRange('2026-04-01')).targetMins;
  const mayT = m0.summarize(monthRange('2026-05-01')).targetMins;
  const entries = [];
  const p2 = (n) => String(n).padStart(2, '0');
  const fill = (date, mins) =>
    entries.push({ date, start: '00:00', end: `${p2(Math.floor(mins / 60))}:${p2(mins % 60)}`, breakMins: 0 });
  let left = aprT - 420, d = 1;
  while (left > 0) { const x = Math.min(left, 600); fill(`2026-04-${String(d++).padStart(2, '0')}`, x); left -= x; }
  left = mayT + 420; d = 1;
  while (left > 0) { const x = Math.min(left, 600); fill(`2026-05-${String(d++).padStart(2, '0')}`, x); left -= x; }
  const m = makeModel({ entries, daysOff: [], config: cfg({ openingDate: '2026-04-01' }) });
  assert.equal(m.summarize(monthRange('2026-04-01')).diffMins, -420);
  assert.equal(m.summarize(monthRange('2026-05-01')).diffMins, 420);
  assert.equal(m.balanceAt('2026-05-31'), 0);
});

test('entries: minutes and validation', () => {
  assert.equal(entryMinutes(entry('2026-05-05', '09:00', '13:30', 30)), 240);
  assert.equal(validateEntry(entry('2026-05-05', '09:00', '13:30', 30)), null);
  assert.match(validateEntry(entry('2026-05-05', '13:00', '09:00')), /after start/);
  assert.match(validateEntry(entry('2026-05-05', '09:00', '09:30', 45)), /Break/);
  assert.match(validateEntry(entry('', '09:00', '10:00')), /date/);
});

test('week ranges respect the week start', () => {
  assert.deepEqual(weekRange('2026-05-06', 1), { from: '2026-05-04', to: '2026-05-10' });
  assert.deepEqual(weekRange('2026-05-06', 0), { from: '2026-05-03', to: '2026-05-09' });
  assert.deepEqual(weekRange('2026-05-04', 1), { from: '2026-05-04', to: '2026-05-10' });
});

test('shiftAnchor handles month and year edges', () => {
  assert.equal(shiftAnchor('month', '2026-01-31', -1), '2025-12-01');
  assert.equal(shiftAnchor('month', '2026-12-15', 1), '2027-01-01');
  assert.equal(shiftAnchor('year', '2026-06-01', 1), '2027-01-01');
  assert.equal(shiftAnchor('week', '2026-12-29', 1), '2027-01-05');
});

test('parseHoursInput', () => {
  assert.equal(parseHoursInput('7'), 420);
  assert.equal(parseHoursInput('-3.5'), -210);
  assert.equal(parseHoursInput('+2:30'), 150);
  assert.equal(parseHoursInput('−1h 15m'), -75);
  assert.equal(parseHoursInput('45m'), 45);
  assert.equal(parseHoursInput(''), 0);
  assert.equal(parseHoursInput('abc'), null);
});

test('fmtMins', () => {
  assert.equal(fmtMins(435), '7h 15m');
  assert.equal(fmtMins(420, 'hm', true), '+7h');
  assert.equal(fmtMins(-45), '−45m');
  assert.equal(fmtMins(435, 'dec', true), '+7.25h');
  assert.equal(fmtMins(330, 'dec'), '5.5h');
  assert.equal(fmtMins(0, 'hm', true), '0m');
  assert.equal(fmtMins(null), '—');
});

test('no target before the opening date', () => {
  const m = makeModel({ entries: [entry('2026-04-07', '09:00', '10:00')], daysOff: [], config: cfg({ openingDate: '2026-05-15' }) });
  const april = m.summarize(monthRange('2026-04-01'));
  assert.equal(april.targetMins, 0);
  assert.equal(april.workedMins, 60);
  // May: only 15, 19-22, 26-29 count (Fri 15 + 8 Tue-Fri days).
  assert.equal(m.summarize(monthRange('2026-05-01')).targetMins, 9 * 330);
  const rows = m.monthly('2026', '2026-06-10');
  assert.equal(rows[3].beforeStart, true);
  assert.equal(rows[4].beforeStart, false);
});

test('fmtTime shows a 12-hour clock', () => {
  assert.equal(fmtTime('09:00'), '9:00 am');
  assert.equal(fmtTime('12:30'), '12:30 pm');
  assert.equal(fmtTime('00:15'), '12:15 am');
  assert.equal(fmtTime('17:45'), '5:45 pm');
});
