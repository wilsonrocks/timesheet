import {
  weekRange, monthRange, yearRange, shiftAnchor, eachDay, entryMinutes, validateEntry,
  fmtDate, fmtTime, minDate, maxDate, DAY_OFF_TYPES, MONTH_NAMES, parseHM,
} from '../calc.js';
import { saveEntry, deleteEntry, setDayOff } from '../db.js';
import { esc, signClass, stat } from '../ui.js';
import { exportXlsx, exportMonthXlsx } from '../export.js';

// The filter and form draft live at module level, so they survive re-renders.
const KINDS = { week: 'Week', month: 'Month', year: 'Year', all: 'All', custom: 'Custom' };
const filter = {
  kind: localStorage.getItem('ts.filterKind') || 'week',
  anchor: null,
  from: null,
  to: null,
};
let draft = null;   // the add/edit form's values
let lastDraftDate = null;

/** Used by the Summary view to jump to a month. */
export function showMonth(date) {
  filter.kind = 'month';
  filter.anchor = date;
}

function currentRange(ctx) {
  const a = filter.anchor || ctx.today;
  switch (filter.kind) {
    case 'week': return weekRange(a, ctx.config.weekStart);
    case 'month': return monthRange(a);
    case 'year': return yearRange(a);
    case 'custom': {
      const from = filter.from || monthRange(ctx.today).from;
      const to = filter.to || ctx.today;
      return from <= to ? { from, to } : { from: to, to: from };
    }
    default: {
      const span = ctx.model.dataSpan();
      return {
        from: minDate(span?.from || ctx.today, ctx.config.openingDate || ctx.today),
        to: monthRange(maxDate(span?.to || ctx.today, ctx.today)).to,
      };
    }
  }
}

function rangeLabel(ctx, r) {
  const a = filter.anchor || ctx.today;
  switch (filter.kind) {
    case 'week': return `Week of ${fmtDate(r.from, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    case 'month': return `${MONTH_NAMES[Number(a.slice(5, 7)) - 1]} ${a.slice(0, 4)}`;
    case 'year': return a.slice(0, 4);
    default: return `${fmtDate(r.from, { day: 'numeric', month: 'short', year: 'numeric' })} – ${fmtDate(r.to, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }
}

/** "Thursday" (or "Thursday · Christmas Day" for a bank holiday), shown beside the date field. */
let dowNames = new Map();
function dowLabel(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return '';
  const day = fmtDate(date, { weekday: 'long' });
  const name = dowNames.get(date);
  return name ? `${day} · ${name}` : day;
}

function newDraft(date) {
  const last = JSON.parse(localStorage.getItem('ts.lastTimes') || '{}');
  return { id: null, date, start: last.start || '', end: last.end || '', breakMins: last.breakMins ?? 0, note: '' };
}

export function render(el, ctx) {
  const { model, data, today, fmt } = ctx;
  const range = currentRange(ctx);
  dowNames = model.offNames;
  if (!draft) draft = newDraft(lastDraftDate || today);

  const s = model.summarize(range, today);
  const balanceDate = minDate(range.to, today);
  const balance = range.from > today ? null : model.balanceAt(balanceDate);
  const targetSub = range.to < model.opening ? 'before tracking started'
    : s.targetMins !== s.targetToDateMins ? `${fmt(s.targetMins)} for the whole ${filter.kind === 'week' ? 'week' : filter.kind === 'month' ? 'month' : 'period'}` : '';

  // Group entries by day.
  const byDay = new Map();
  for (const e of data.entries) {
    if (e.date < range.from || e.date > range.to) continue;
    if (!byDay.has(e.date)) byDay.set(e.date, []);
    byDay.get(e.date).push(e);
  }
  for (const list of byDay.values()) list.sort((a, b) => a.start.localeCompare(b.start));

  // Week/month: show every day so gaps are visible. Longer ranges: only days with something on them.
  const showAll = filter.kind === 'week' || filter.kind === 'month';
  let days = showAll
    ? [...eachDay(range.from, range.to)]
    : [...new Set([...byDay.keys(), ...[...model.off.keys()].filter((d) => d >= range.from && d <= range.to)])].sort();
  if (!showAll) days.reverse();

  const navigable = ['week', 'month', 'year'].includes(filter.kind);
  const draftMins = draft.start && draft.end && !validateEntry(draft) ? entryMinutes(draft) : null;

  el.innerHTML = `
    <section class="toolbar">
      <div class="seg" role="group" aria-label="Period">
        ${Object.entries(KINDS).map(([k, label]) =>
          `<button type="button" data-kind="${k}" class="${filter.kind === k ? 'on' : ''}">${label}</button>`).join('')}
      </div>
      <div class="period">
        ${navigable ? '<button type="button" class="icon" data-shift="-1" aria-label="Previous">‹</button>' : ''}
        <strong>${esc(rangeLabel(ctx, range))}</strong>
        ${navigable ? `<button type="button" class="icon" data-shift="1" aria-label="Next">›</button>
          <button type="button" class="link" data-shift="0">Today</button>` : ''}
      </div>
      ${filter.kind === 'custom' ? `<div class="custom">
        <label>From <input type="date" name="cfrom" value="${range.from}"></label>
        <label>To <input type="date" name="cto" value="${range.to}"></label></div>` : ''}
      <button type="button" class="secondary" data-export>${filter.kind === 'month' ? `Export ${esc(rangeLabel(ctx, range).split(' ')[0])} to Excel` : 'Export to Excel'}</button>
    </section>

    <section class="stats">
      ${stat('Worked', fmt(s.workedMins))}
      ${stat(range.to > today ? 'Target so far' : 'Target', fmt(s.targetToDateMins), '', targetSub)}
      ${stat(s.diffMins >= 0 ? 'Over' : 'Under', fmt(s.diffMins, true), signClass(s.diffMins), 'for this period')}
      ${stat('Running balance', fmt(balance, true), signClass(balance),
        balance == null ? `starts ${fmtDate(ctx.config.openingDate, { day: 'numeric', month: 'short', year: 'numeric' })}` : `as of ${fmtDate(balanceDate)}`)}
    </section>

    <form class="card entry-form" autocomplete="off">
      <h2>${draft.id ? 'Edit entry' : 'Add time'}</h2>
      <div class="fields">
        <label class="date-field"><span class="date-label">Date <span class="dow">${esc(dowLabel(draft.date))}</span></span>
          <input type="date" name="date" value="${esc(draft.date)}" required></label>
        <label>Start <input type="time" name="start" value="${esc(draft.start)}" required></label>
        <label>End <input type="time" name="end" value="${esc(draft.end)}" required></label>
        <label>Break (mins) <input type="number" name="breakMins" min="0" step="5" value="${esc(draft.breakMins)}"></label>
        <label class="grow">Note <input type="text" name="note" value="${esc(draft.note)}" placeholder="optional"></label>
      </div>
      <div class="form-actions">
        <span class="draft-total muted">${draftMins != null ? `= ${fmt(draftMins)}` : ''}</span>
        <span class="form-error error" aria-live="polite"></span>
        ${draft.id ? '<button type="button" class="link" data-cancel>Cancel</button>' : ''}
        <button type="submit">${draft.id ? 'Save' : 'Add'}</button>
      </div>
    </form>

    <section class="days">
      ${days.length ? days.map((d) => dayHtml(ctx, d, byDay.get(d) || [], !showAll)).join('')
        : '<p class="muted empty">Nothing logged in this period.</p>'}
    </section>`;

  wire(el, ctx, range);
}

function dayHtml(ctx, date, entries, withYear) {
  const { model, fmt, today } = ctx;
  const worked = entries.reduce((t, e) => t + entryMinutes(e), 0);
  const offType = model.off.get(date);
  const target = model.target(date);
  const diff = worked - target;
  const isFuture = date > today;
  const quiet = !entries.length && !target && !offType;
  return `
    <div class="day ${quiet ? 'quiet' : ''} ${date === today ? 'today' : ''}" data-date="${date}">
      <div class="day-head">
        <div class="day-name">${esc(fmtDate(date, { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }))}</div>
        <div class="day-meta">
          ${model.offNames.get(date) ? `<span class="off-name">${esc(model.offNames.get(date))}</span>` : ''}
          ${target ? `<span class="muted">target ${fmt(target)}</span>` : ''}
          <select data-off aria-label="Day off" class="${offType ? 'is-off' : ''}">
            <option value="">${offType ? 'Working day' : 'Day off…'}</option>
            ${Object.entries(DAY_OFF_TYPES).map(([k, v]) => `<option value="${k}" ${offType === k ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
          <button type="button" class="icon" data-add title="Add time on this day" aria-label="Add time on this day">+</button>
        </div>
        <div class="day-total">
          ${worked ? `<strong>${fmt(worked)}</strong>` : ''}
          ${(worked || target) && !(isFuture && !worked) ? `<span class="${signClass(diff)}">${fmt(diff, true)}</span>` : ''}
        </div>
      </div>
      ${entries.map((e) => `
        <div class="entry" data-id="${e.id}">
          <span class="times">${esc(fmtTime(e.start))} – ${esc(fmtTime(e.end))}</span>
          <span class="muted brk">${e.breakMins ? `${e.breakMins}m break` : ''}</span>
          <span class="hrs">${fmt(entryMinutes(e))}</span>
          <span class="note">${esc(e.note)}</span>
          <span class="actions">
            <button type="button" class="link" data-edit>Edit</button>
            <button type="button" class="link danger" data-del>Delete</button>
          </span>
        </div>`).join('')}
    </div>`;
}

function wire(el, ctx, range) {
  const form = el.querySelector('form');
  const readForm = () => ({ ...draft, ...Object.fromEntries(new FormData(form)) });

  el.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
    filter.kind = b.dataset.kind;
    localStorage.setItem('ts.filterKind', filter.kind);
    if (filter.kind === 'custom' && !filter.from) { filter.from = range.from; filter.to = range.to; }
    draft = readForm();
    render(el, ctx);
  }));
  el.querySelectorAll('[data-shift]').forEach((b) => b.addEventListener('click', () => {
    const dir = Number(b.dataset.shift);
    filter.anchor = dir ? shiftAnchor(filter.kind, filter.anchor || ctx.today, dir) : null;
    draft = readForm();
    render(el, ctx);
  }));
  el.querySelectorAll('.custom input').forEach((i) => i.addEventListener('change', () => {
    if (!i.value) return;
    filter[i.name === 'cfrom' ? 'from' : 'to'] = i.value;
    draft = readForm();
    render(el, ctx);
  }));
  el.querySelector('[data-export]').addEventListener('click', () => {
    if (filter.kind === 'month') {
      exportMonthXlsx({ ...ctx.data, model: ctx.model, month: range.from, today: ctx.today });
    } else {
      exportXlsx({ ...ctx.data, model: ctx.model, range, today: ctx.today, label: rangeLabel(ctx, range) });
    }
  });

  // Live total and weekday while typing.
  form.addEventListener('input', () => {
    const d = readForm();
    form.querySelector('.dow').textContent = dowLabel(d.date);
    const out = form.querySelector('.draft-total');
    out.textContent = d.start && d.end && !validateEntry(d) ? `= ${ctx.fmt(entryMinutes(d))}` : '';
    form.querySelector('.form-error').textContent = '';
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = readForm();
    d.breakMins = d.breakMins === '' ? 0 : Number(d.breakMins);
    const err = validateEntry(d);
    if (err) { form.querySelector('.form-error').textContent = err; return; }
    const overlap = ctx.data.entries.find((e) => e.date === d.date && e.id !== d.id
      && parseHM(d.start) < parseHM(e.end) && parseHM(e.start) < parseHM(d.end));
    if (overlap && !confirm(`This overlaps ${fmtTime(overlap.start)} – ${fmtTime(overlap.end)} on the same day. Save anyway?`)) return;
    await saveEntry(d);
    localStorage.setItem('ts.lastTimes', JSON.stringify({ start: d.start, end: d.end, breakMins: d.breakMins }));
    ctx.toast(d.id ? 'Entry updated' : `Added ${ctx.fmt(entryMinutes(d))} on ${fmtDate(d.date)}`);
    lastDraftDate = d.date;
    // If the entry is outside the current view, jump to it so she can see it landed.
    if (d.date < range.from || d.date > range.to) filter.anchor = d.date;
    draft = { ...newDraft(d.date), start: '', end: '', breakMins: d.breakMins };
    await ctx.refresh();
  });

  el.querySelector('[data-cancel]')?.addEventListener('click', () => {
    draft = newDraft(lastDraftDate || ctx.today);
    render(el, ctx);
  });

  el.querySelector('.days').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button');
    if (!btn) return;
    const date = btn.closest('.day')?.dataset.date;
    const id = Number(btn.closest('.entry')?.dataset.id);
    const entry = ctx.data.entries.find((e) => e.id === id);
    if (btn.hasAttribute('data-add')) {
      // Keep any times already typed, unless the form was editing another entry.
      draft = draft.id ? newDraft(date) : { ...readForm(), id: null, date };
      render(el, ctx);
      el.querySelector('input[name=start]').focus();
    } else if (btn.hasAttribute('data-edit') && entry) {
      draft = { ...entry };
      render(el, ctx);
      el.querySelector('form').scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.querySelector('input[name=start]').focus({ preventScroll: true });
    } else if (btn.hasAttribute('data-del') && entry) {
      if (!confirm(`Delete ${fmtTime(entry.start)} – ${fmtTime(entry.end)} on ${fmtDate(entry.date)}?`)) return;
      await deleteEntry(id);
      if (draft?.id === id) draft = null;
      ctx.toast('Entry deleted');
      await ctx.refresh();
    }
  });

  el.querySelector('.days').addEventListener('change', async (ev) => {
    const sel = ev.target.closest('[data-off]');
    if (!sel) return;
    const date = sel.closest('.day').dataset.date;
    draft = readForm();
    await setDayOff(date, sel.value);
    ctx.toast(sel.value ? `${fmtDate(date)} marked as ${DAY_OFF_TYPES[sel.value]}` : `${fmtDate(date)} is a normal day again`);
    await ctx.refresh();
  });
}

