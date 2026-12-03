// Excel (.xlsx) export via SheetJS. Hours are written as decimal numbers so they sum in Excel.
import * as XLSX from '../vendor/xlsx.mjs';
import {
  entryMinutes, monthRange, weekRange, addDays, minDate, fmtDate, DAY_NAMES, DAY_OFF_TYPES,
  MONTH_NAMES, weekday, eachDay, shiftAnchor, ruleFor, perDayTarget,
} from './calc.js';

// Excel stores a time of day as a fraction of a day.
const xlTime = (hm) => {
  const [h, m] = hm.split(':').map(Number);
  return { t: 'n', v: (h * 60 + m) / 1440, z: 'h:mm AM/PM' };
};
const hrs = (mins) => (mins == null ? null : Math.round((mins / 60) * 100) / 100);
const xlDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d); // local midnight, so Excel shows the same calendar day
};

function sheet(rows, widths, { hourCols = [], dateCols = [] } = {}) {
  const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true });
  ws['!cols'] = widths.map((wch) => ({ wch }));
  const range = XLSX.utils.decode_range(ws['!ref']);
  for (let r = 1; r <= range.e.r; r++) {
    for (const c of hourCols) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === 'n') cell.z = '0.00';
    }
    for (const c of dateCols) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell) cell.z = 'dd/mm/yyyy';
    }
  }
  return ws;
}

/** Builds and downloads a workbook for `range`, using a model from makeModel(). */
export function exportXlsx({ entries, daysOff, model, range, today, label }) {
  const inRange = (d) => d >= range.from && d <= range.to;
  const wb = XLSX.utils.book_new();

  // Entries
  const es = entries.filter((e) => inRange(e.date))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  XLSX.utils.book_append_sheet(wb, sheet([
    ['Date', 'Day', 'Start', 'End', 'Break (mins)', 'Hours', 'Note'],
    ...es.map((e) => [xlDate(e.date), DAY_NAMES[weekday(e.date)], xlTime(e.start), xlTime(e.end),
      Number(e.breakMins) || 0, hrs(entryMinutes(e)), e.note || '']),
  ], [12, 6, 9, 9, 12, 8, 40], { hourCols: [5], dateCols: [0] }), 'Entries');

  // Months
  const monthRows = [];
  for (let d = monthRange(range.from).from; d <= range.to; d = addDays(monthRange(d).to, 1)) {
    const mr = monthRange(d);
    const clipped = { from: mr.from < range.from ? range.from : mr.from, to: minDate(mr.to, range.to) };
    const s = model.summarize(clipped, today);
    const future = clipped.from > today;
    monthRows.push([
      `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`,
      hrs(s.workedMins), hrs(s.targetMins), hrs(s.targetToDateMins),
      future ? null : hrs(s.diffMins),
      future ? null : hrs(model.balanceAt(minDate(clipped.to, today))),
    ]);
  }
  XLSX.utils.book_append_sheet(wb, sheet([
    ['Month', 'Worked', 'Target', 'Target to date', 'Over / under', 'Running balance'],
    ...monthRows,
  ], [16, 9, 9, 14, 13, 16], { hourCols: [1, 2, 3, 4, 5] }), 'Months');

  // Weeks
  const weekRows = [];
  const ws0 = model.weekStart;
  for (let d = weekRange(range.from, ws0).from; d <= range.to; d = addDays(d, 7)) {
    const wr = weekRange(d, ws0);
    // Clip to the export range, so a partial first/last week doesn't count days outside it.
    const s = model.summarize({ from: wr.from < range.from ? range.from : wr.from, to: minDate(wr.to, range.to) }, today);
    weekRows.push([xlDate(wr.from), hrs(s.workedMins), hrs(s.targetMins),
      wr.from > today ? null : hrs(s.diffMins)]);
  }
  XLSX.utils.book_append_sheet(wb, sheet([
    ['Week commencing', 'Worked', 'Target', 'Over / under'],
    ...weekRows,
  ], [16, 9, 9, 13], { hourCols: [1, 2, 3], dateCols: [0] }), 'Weeks');

  // Days off
  const offs = daysOff.filter((d) => inRange(d.date)).sort((a, b) => a.date.localeCompare(b.date));
  XLSX.utils.book_append_sheet(wb, sheet([
    ['Date', 'Day', 'Type', 'Name'],
    ...offs.map((o) => [xlDate(o.date), DAY_NAMES[weekday(o.date)], DAY_OFF_TYPES[o.type] || o.type, o.name || '']),
  ], [12, 6, 14, 28], { dateCols: [0] }), 'Days off');

  const safe = (label || `${fmtDate(range.from, {})}`).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-');
  XLSX.writeFile(wb, `timesheet-${safe || 'export'}.xlsx`);
}

// ---------- One month as a timesheet ----------

const monthLabel = (d) => `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

function describeRule(rule) {
  if (!rule || !rule.hoursPerWeek) return 'No target';
  const days = WEEK_ORDER.filter((d) => rule.workDays.includes(d)).map((d) => DAY_NAMES[d]).join(', ');
  return `${rule.hoursPerWeek}h per week (${days}) = ${hrs(perDayTarget(rule)).toFixed(2)}h per working day`;
}

/**
 * A single-sheet timesheet for one month: every day with its entries and target, totals,
 * the balance brought forward and carried forward, and what that means for the month ahead.
 * Totals are Excel formulas (with cached values), so the sheet stays consistent if edited.
 */
export function exportMonthXlsx({ entries, model, config, month, today }) {
  const mr = monthRange(month);
  const label = monthLabel(mr.from);
  const prevLabel = monthLabel(shiftAnchor('month', mr.from, -1));
  const next = monthRange(shiftAnchor('month', mr.from, 1));
  const nextLabel = monthLabel(next.from);
  const inProgress = mr.to >= today;
  const opening = model.opening;

  const rules = [...new Set([...eachDay(mr.from, mr.to)].map((d) => ruleFor(d, model.rules)))];
  const rows = [[`Timesheet: ${label}`]];
  for (const r of rules) {
    rows.push([`Target${rules.length > 1 && r ? ` from ${fmtDate(maxStr(r.from, mr.from), { day: 'numeric', month: 'short' })}` : ''}: ${describeRule(r)}`]);
  }
  if (inProgress) rows.push([`Month in progress. Targets are counted up to ${fmtDate(minDate(today, mr.to), { day: 'numeric', month: 'long', year: 'numeric' })}.`]);
  rows.push([]);

  // Day rows
  rows.push(['Date', 'Day', 'Start', 'End', 'Break (mins)', 'Hours', 'Target', 'Day off', 'Note']);
  const first = rows.length;
  let workedMins = 0, targetMins = 0;
  for (const d of eachDay(mr.from, mr.to)) {
    const es = entries.filter((e) => e.date === d).sort((a, b) => a.start.localeCompare(b.start));
    const t = d <= today ? model.target(d) : 0;
    targetMins += t;
    const off = model.offNames.get(d) || DAY_OFF_TYPES[model.off.get(d)] || '';
    const base = [xlDate(d), DAY_NAMES[weekday(d)]];
    if (!es.length) rows.push([...base, '', '', '', null, t ? hrs(t) : null, off, '']);
    es.forEach((e, i) => {
      const m = entryMinutes(e);
      workedMins += m;
      rows.push([...base, xlTime(e.start), xlTime(e.end), Number(e.breakMins) || 0, hrs(m),
        i === 0 && t ? hrs(t) : null, i === 0 ? off : '', e.note || '']);
    });
  }
  const last = rows.length - 1;
  rows.push([]);
  const totalRow = rows.length;
  rows.push(['Total', '', '', '', '', hrs(workedMins), hrs(targetMins)]);
  rows.push([]);

  // Balance block: labels in column A, figures in column F (under "Hours").
  const formulas = [];   // [row, formula, cachedMins]
  const line = (text, mins, formula) => {
    const r = rows.length;
    rows.push([text, '', '', '', '', hrs(mins)]);
    if (formula) formulas.push([r, formula]);
    return r;
  };
  const F = (r) => `F${r + 1}`;
  const labelRows = [];
  const signedRows = [];

  let bf = null, bfLabel = '';
  if (mr.to < opening) {
    rows.push(['Not tracked: this month is before the start date in Settings.']);
  } else {
    if (mr.from <= opening) {
      bf = Number(config.openingBalanceMins) || 0;
      bfLabel = `Opening balance on ${fmtDate(opening, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    } else {
      bf = model.balanceAt(addDays(mr.from, -1));
      bfLabel = `Brought forward from ${prevLabel}`;
    }
    const over = workedMins - targetMins;
    const cf = bf + over;
    const rBf = line(bfLabel, bf);
    const rW = line(`Worked in ${label}`, workedMins, `F${totalRow + 1}`);
    const rT = line(inProgress ? `Target to date` : `Target for ${label}`, targetMins, `G${totalRow + 1}`);
    const rO = line(`Over (+) / under (−) for ${label}`, over, `${F(rW)}-${F(rT)}`);
    const rC = line(inProgress ? 'Balance so far' : `Carried forward to ${nextLabel}`, cf, `${F(rBf)}+${F(rO)}`);
    labelRows.push(rBf, rW, rT, rO, rC);
    signedRows.push(rBf, rO, rC);
    rows.push([]);

    if (inProgress) {
      const full = model.summarize(mr, today).targetMins;
      const rest = full - targetMins;
      rows.push([`Rest of ${label}`]);
      labelRows.push(rows.length - 1);
      const rR = line(`Target for the rest of ${label}`, rest);
      const rN = line(`Hours still needed in ${label} (remaining target − balance)`, rest - cf, `${F(rR)}-${F(rC)}`);
      labelRows.push(rR, rN);
    } else {
      const nextTarget = model.summarize(next).targetMins;
      rows.push([`Looking ahead: ${nextLabel}`]);
      labelRows.push(rows.length - 1);
      const rNT = line(`Target for ${nextLabel}`, nextTarget);
      const rCF = line(`Balance carried forward (over + / under −)`, cf, F(rC));
      const rN = line(`Hours needed in ${nextLabel} (target − balance)`, nextTarget - cf, `${F(rNT)}-${F(rCF)}`);
      signedRows.push(rCF);
      labelRows.push(rNT, rCF, rN);
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true });
  ws['!cols'] = [12, 6, 9, 9, 12, 9, 9, 22, 40].map((wch) => ({ wch }));
  const cell = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
  for (let r = first; r <= last; r++) {
    if (cell(r, 0)) cell(r, 0).z = 'dd/mm/yyyy';
    for (const c of [5, 6]) if (cell(r, c)?.t === 'n') cell(r, c).z = '0.00';
  }
  const range = (c) => `${XLSX.utils.encode_col(c)}${first + 1}:${XLSX.utils.encode_col(c)}${last + 1}`;
  for (const [c, v] of [[5, workedMins], [6, targetMins]]) {
    ws[XLSX.utils.encode_cell({ r: totalRow, c })] = { t: 'n', v: hrs(v), f: `SUM(${range(c)})`, z: '0.00' };
  }
  for (const r of labelRows) {
    const c = cell(r, 5);
    if (c?.t === 'n') c.z = signedRows.includes(r) ? '+0.00;-0.00;0.00' : '0.00';
  }
  for (const [r, f] of formulas) {
    const c = cell(r, 5);
    c.f = f;
  }
  // Let long labels span the narrow date/time columns.
  ws['!merges'] = [
    ...labelRows.map((r) => ({ s: { r, c: 0 }, e: { r, c: 4 } })),
    ...rows.slice(0, first - 2).map((_, r) => ({ s: { r, c: 0 }, e: { r, c: 8 } })),
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, label);
  XLSX.writeFile(wb, `timesheet-${mr.from.slice(0, 7)}.xlsx`);
}

const maxStr = (a, b) => (a > b ? a : b);
