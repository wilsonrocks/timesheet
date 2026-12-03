import { saveConfig, restoreBackup, getMeta, applyBankHolidays } from '../db.js';
import { BANK_HOLIDAYS } from '../bank-holidays.js';
import {
  DAY_NAMES, perDayTarget, parseHoursInput, fmtDate, sortRules, maxDate, monthRange,
} from '../calc.js';
import { esc, downloadBackup } from '../ui.js';
import { exportXlsx } from '../export.js';

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon..Sun

let rulesDraft = null; // unsaved edits to the target rules

export function render(el, ctx) {
  const { config, fmt } = ctx;
  rulesDraft = rulesDraft || sortRules(config.rules).map((r) => ({ ...r, workDays: [...r.workDays] }));

  el.innerHTML = `
    <section class="card">
      <h2>Weekly target</h2>
      <p class="muted small">Her target per working day is the weekly hours divided by the number of working days.
        Time worked on any other day still counts. If the arrangement changes, add a change from the date
        it starts, so earlier months keep their old target.</p>
      <div class="table-wrap">
      <table class="rules">
        <thead><tr><th>From</th><th>Hours / week</th><th>Working days</th><th>Per day</th><th></th></tr></thead>
        <tbody>
          ${rulesDraft.map((r, i) => `
            <tr data-i="${i}">
              <td>${i === 0 ? '<span class="muted">The start</span>' : `<input type="date" name="from" value="${esc(r.from)}">`}</td>
              <td><input type="number" name="hours" min="0" max="168" step="0.25" value="${esc(r.hoursPerWeek)}" class="narrow"></td>
              <td class="daypicks">${DAY_ORDER.map((d) => `<label class="daypick">
                <input type="checkbox" name="wd" value="${d}" ${r.workDays.includes(d) ? 'checked' : ''}>${DAY_NAMES[d]}</label>`).join('')}</td>
              <td class="per-day">${fmt(perDayTarget(r))}</td>
              <td>${i > 0 ? '<button type="button" class="link danger" data-remove>Remove</button>' : ''}</td>
            </tr>`).join('')}
        </tbody>
      </table>
      </div>
      <div class="form-actions">
        <span class="rules-error error"></span>
        <button type="button" class="secondary" data-add-rule>Add a change…</button>
        <button type="button" data-save-rules>Save target</button>
      </div>
    </section>

    <section class="card">
      <h2>Running balance</h2>
      <p class="muted small">The balance counts from this date. If she was already over or under when she
        started using the app, enter that here (e.g. <code>3.5</code>, <code>-2:15</code>).</p>
      <div class="fields">
        <label>Start date <input type="date" name="openingDate" value="${esc(config.openingDate)}"></label>
        <label>Balance on that date (hours) <input type="text" name="openingBalance"
          value="${esc(fmtSigned(config.openingBalanceMins))}" class="narrow" inputmode="decimal"></label>
        <button type="button" data-save-opening>Save</button>
      </div>
      <span class="opening-error error"></span>
    </section>

    <section class="card">
      <h2>Preferences</h2>
      <div class="fields">
        <label>Week starts on
          <select name="weekStart">
            <option value="1" ${config.weekStart === 1 ? 'selected' : ''}>Monday</option>
            <option value="0" ${config.weekStart === 0 ? 'selected' : ''}>Sunday</option>
          </select></label>
        <label>Show hours as
          <select name="display">
            <option value="hm" ${config.display === 'hm' ? 'selected' : ''}>7h 15m</option>
            <option value="dec" ${config.display === 'dec' ? 'selected' : ''}>7.25h</option>
          </select></label>
        <label>Bank holidays
          <select name="bankRegion">
            ${Object.entries(BANK_HOLIDAYS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}
            <option value="">None</option>
          </select></label>
      </div>
      <p class="muted small">Bank holidays (from gov.uk, ${bankYears()}) are filled in as days off. You can still change any
        of them in the log. A bank holiday on a day she doesn't normally work, such as a Monday, doesn't change her target.</p>
    </section>

    <section class="card">
      <h2>Your data</h2>
      <p class="muted small">Everything is stored only in this browser on this computer. Nothing is sent anywhere.
        Download a backup now and then. Clearing browsing data or a broken laptop would otherwise lose it.</p>
      <p class="small">Last backup: <strong class="last-backup">…</strong> · Storage:
        <span class="persisted">…</span></p>
      <div class="buttons">
        <button type="button" data-backup>Download backup</button>
        <label class="button secondary">Restore from backup…<input type="file" accept=".json,application/json" hidden data-restore></label>
        <button type="button" class="secondary" data-export-all>Export everything to Excel</button>
      </div>
    </section>

    <section class="card">
      <h2>About</h2>
      <p class="small">Version <strong>${esc(ctx.swVersion || 'dev')}</strong>.
        Updates download automatically and you'll see a banner when one is ready.</p>
      <button type="button" class="secondary" data-check-update>Check for updates now</button>
    </section>`;

  wire(el, ctx);
  fillAsync(el);
}

function bankYears() {
  const dates = Object.values(BANK_HOLIDAYS).flatMap((r) => r.events.map(([d]) => d)).sort();
  return `${dates[0].slice(0, 4)}–${dates[dates.length - 1].slice(0, 4)}`;
}

function fmtSigned(mins) {
  if (!mins) return '0';
  const h = Math.round((mins / 60) * 100) / 100;
  return (h > 0 ? '+' : '') + h;
}

async function fillAsync(el) {
  el.querySelector('[name=bankRegion]').value = (await getMeta('bankHolidayRegion')) ?? '';
  const last = await getMeta('lastBackup');
  el.querySelector('.last-backup').textContent = last
    ? new Date(last).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
  const persisted = await navigator.storage?.persisted?.();
  el.querySelector('.persisted').textContent = persisted
    ? 'protected from automatic clean-up' : 'the browser may clear it if the disk gets full, so keep backups';
}

function readRules(el) {
  return [...el.querySelectorAll('.rules tbody tr')].map((tr, i) => ({
    from: i === 0 ? '2000-01-01' : tr.querySelector('[name=from]').value,
    hoursPerWeek: Number(tr.querySelector('[name=hours]').value),
    workDays: [...tr.querySelectorAll('[name=wd]:checked')].map((c) => Number(c.value)).sort(),
  }));
}

function validateRules(rules) {
  const seen = new Set();
  for (const r of rules) {
    if (!r.from) return 'Every change needs a start date.';
    if (seen.has(r.from)) return 'Two changes start on the same date.';
    seen.add(r.from);
    if (!(r.hoursPerWeek >= 0)) return 'Hours per week must be 0 or more.';
    if (r.hoursPerWeek > 0 && !r.workDays.length) return 'Tick at least one working day.';
  }
  return null;
}

function wire(el, ctx) {
  const save = async (patch, msg) => {
    await saveConfig({ ...ctx.config, ...patch });
    ctx.toast(msg);
    await ctx.refresh();
  };

  // Target rules
  const rulesTable = el.querySelector('.rules');
  rulesTable.addEventListener('input', () => {
    rulesDraft = readRules(el);
    rulesTable.querySelectorAll('tbody tr').forEach((tr, i) => {
      tr.querySelector('.per-day').textContent = ctx.fmt(perDayTarget(rulesDraft[i]));
    });
    el.querySelector('.rules-error').textContent = '';
  });
  rulesTable.addEventListener('click', (ev) => {
    if (!ev.target.closest('[data-remove]')) return;
    rulesDraft = readRules(el);
    rulesDraft.splice(Number(ev.target.closest('tr').dataset.i), 1);
    render(el, ctx);
  });
  el.querySelector('[data-add-rule]').addEventListener('click', () => {
    rulesDraft = readRules(el);
    const last = rulesDraft[rulesDraft.length - 1];
    rulesDraft.push({ ...last, workDays: [...last.workDays], from: maxDate(ctx.today, last.from) === last.from ? '' : ctx.today });
    render(el, ctx);
  });
  el.querySelector('[data-save-rules]').addEventListener('click', async () => {
    const rules = readRules(el);
    const err = validateRules(rules);
    if (err) { el.querySelector('.rules-error').textContent = err; return; }
    rulesDraft = null;
    await save({ rules: sortRules(rules) }, 'Target saved');
  });

  // Opening balance
  el.querySelector('[data-save-opening]').addEventListener('click', async () => {
    const date = el.querySelector('[name=openingDate]').value;
    const mins = parseHoursInput(el.querySelector('[name=openingBalance]').value);
    const errEl = el.querySelector('.opening-error');
    if (!date) { errEl.textContent = 'Pick a start date.'; return; }
    if (mins == null) { errEl.textContent = 'Enter hours like 3.5, -2 or +1:30.'; return; }
    await save({ openingDate: date, openingBalanceMins: mins },
      `Balance now counts from ${fmtDate(date, { day: 'numeric', month: 'short', year: 'numeric' })}`);
  });

  // Preferences: saved as soon as they change
  el.querySelector('[name=weekStart]').addEventListener('change', (e) =>
    save({ weekStart: Number(e.target.value) }, 'Saved'));
  el.querySelector('[name=display]').addEventListener('change', (e) =>
    save({ display: e.target.value }, 'Saved'));
  el.querySelector('[name=bankRegion]').addEventListener('change', async (e) => {
    await applyBankHolidays(e.target.value);
    ctx.toast(e.target.value ? `Bank holidays set to ${BANK_HOLIDAYS[e.target.value].label}` : 'Bank holidays removed');
    await ctx.refresh();
  });

  // Data
  el.querySelector('[data-backup]').addEventListener('click', async () => {
    await downloadBackup();
    ctx.toast('Backup downloaded');
    await ctx.refresh();
  });
  el.querySelector('[data-restore]').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const n = data.entries?.length ?? 0;
      if (!confirm(`Replace ALL current data with this backup (${n} entries, from ${data.exportedAt?.slice(0, 10) || 'unknown date'})?`)) return;
      await restoreBackup(data);
      rulesDraft = null;
      ctx.toast('Backup restored');
      await ctx.refresh();
    } catch (err) {
      ctx.toast(err instanceof SyntaxError ? "That file isn't valid JSON." : err.message, 'error');
    }
  });
  el.querySelector('[data-export-all]').addEventListener('click', () => {
    const span = ctx.model.dataSpan();
    const from = span ? (span.from < ctx.config.openingDate ? span.from : ctx.config.openingDate) : ctx.today;
    const to = monthRange(span && span.to > ctx.today ? span.to : ctx.today).to;
    exportXlsx({ ...ctx.data, model: ctx.model, range: { from, to }, today: ctx.today, label: 'all' });
  });

  // Updates
  el.querySelector('[data-check-update]').addEventListener('click', async () => {
    if (!ctx.swReg) { ctx.toast('Updates are not available here (no service worker).'); return; }
    await ctx.swReg.update().catch(() => {});
    if (!ctx.swReg.installing && !ctx.swReg.waiting) ctx.toast("You're on the latest version.");
  });
}
