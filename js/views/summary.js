import { monthRange, shiftAnchor, MONTH_NAMES, fmtDate } from '../calc.js';
import { esc, signClass, stat } from '../ui.js';
import { showMonth } from './log.js';
import { exportMonthXlsx } from '../export.js';

let year = null;

export function render(el, ctx) {
  const { model, today, fmt, config } = ctx;
  year = year || today.slice(0, 4);

  const thisMonth = monthRange(today);
  const lastMonth = monthRange(shiftAnchor('month', today, -1));
  const tm = model.summarize(thisMonth, today);
  const lm = model.summarize(lastMonth, today);
  const balance = model.balanceAt(today);
  const lmTracked = lastMonth.to >= model.opening;

  const rows = model.monthly(year, today);
  const past = rows.filter((r) => !r.future && !r.beforeStart);
  const totals = past.reduce((t, r) => ({
    worked: t.worked + r.workedMins, target: t.target + r.targetToDateMins, diff: t.diff + r.diffMins,
  }), { worked: 0, target: 0, diff: 0 });

  const words = (m) => (m > 0 ? `${fmt(m)} over` : m < 0 ? `${fmt(-m)} under` : 'exactly on target');
  const monthName = (r) => `${MONTH_NAMES[r.month - 1]}`;

  el.innerHTML = `
    <section class="stats">
      ${lmTracked
        ? stat(`${MONTH_NAMES[Number(lastMonth.from.slice(5, 7)) - 1]}`, fmt(lm.diffMins, true), signClass(lm.diffMins),
          `${fmt(lm.workedMins)} of ${fmt(lm.targetMins)}`)
        : stat(`${MONTH_NAMES[Number(lastMonth.from.slice(5, 7)) - 1]}`, '—', '', 'before tracking started')}
      ${stat(`${MONTH_NAMES[Number(thisMonth.from.slice(5, 7)) - 1]} so far`, fmt(tm.diffMins, true), signClass(tm.diffMins),
        `${fmt(tm.workedMins)} of ${fmt(tm.targetToDateMins)} to date · ${fmt(tm.targetMins)} for the month`)}
      ${stat('Running balance', fmt(balance, true), signClass(balance),
        balance == null ? `starts ${fmtDate(config.openingDate)}` : `since ${fmtDate(config.openingDate, { day: 'numeric', month: 'short', year: 'numeric' })}`)}
    </section>

    ${balance != null ? `<p class="headline">Overall you are <strong class="${signClass(balance)}">${esc(words(balance))}</strong>.
      ${lmTracked ? `Last month you were <strong class="${signClass(lm.diffMins)}">${esc(words(lm.diffMins))}</strong>.` : ''}</p>` : ''}

    <section class="card">
      <div class="card-head">
        <button type="button" class="icon" data-year="-1" aria-label="Previous year">‹</button>
        <h2>${esc(year)}</h2>
        <button type="button" class="icon" data-year="1" aria-label="Next year">›</button>
      </div>
      <div class="table-wrap">
      <table class="months">
        <thead><tr><th>Month</th><th>Worked</th><th>Target</th><th>Over / under</th><th>Running balance</th><th></th></tr></thead>
        <tbody>
          ${rows.map((r) => `
            ${r.beforeStart ? `
            <tr class="future" data-month="${r.from}" tabindex="0" title="Show ${monthName(r)} in the log">
              <td>${monthName(r)}</td>
              <td>${r.workedMins ? fmt(r.workedMins) : ''}</td>
              <td colspan="4" class="muted not-tracked">not tracked (before ${esc(fmtDate(config.openingDate, { day: 'numeric', month: 'short' }))})</td>
            </tr>` : `
            <tr class="${r.future ? 'future' : ''}" data-month="${r.from}" tabindex="0" title="Show ${monthName(r)} in the log">
              <td>${monthName(r)}${!r.future && !r.complete ? ' <span class="muted">(so far)</span>' : ''}</td>
              <td>${r.workedMins || !r.future ? fmt(r.workedMins) : ''}</td>
              <td>${r.future ? `<span class="muted">${fmt(r.targetMins)}</span>`
                : r.complete ? fmt(r.targetMins) : `${fmt(r.targetToDateMins)} <span class="muted">/ ${fmt(r.targetMins)}</span>`}</td>
              <td class="${r.future ? '' : signClass(r.diffMins)}">${r.future ? '' : fmt(r.diffMins, true)}</td>
              <td class="${signClass(r.balanceMins)}">${r.future ? '' : fmt(r.balanceMins, true)}</td>
              <td>${r.future ? '' : `<button type="button" class="link" data-export-month="${r.from}" title="Download ${monthName(r)} as an Excel timesheet">Excel</button>`}</td>
            </tr>`}`).join('')}
        </tbody>
        ${past.length ? `<tfoot><tr><th>Year to date</th><th>${fmt(totals.worked)}</th><th>${fmt(totals.target)}</th>
          <th class="${signClass(totals.diff)}">${fmt(totals.diff, true)}</th><th></th><th></th></tr></tfoot>` : ''}
      </table>
      </div>
      <p class="muted small">Targets only count working days up to today, so a month in progress isn't shown as under.
        The running balance starts from your opening balance (Settings).</p>
    </section>`;

  el.querySelectorAll('[data-year]').forEach((b) => b.addEventListener('click', () => {
    year = String(Number(year) + Number(b.dataset.year));
    render(el, ctx);
  }));
  const open = (tr) => { showMonth(tr.dataset.month); ctx.navigate('log'); };
  el.querySelectorAll('tr[data-month]').forEach((tr) => {
    tr.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-export-month]');
      if (btn) exportMonthXlsx({ ...ctx.data, model: ctx.model, month: btn.dataset.exportMonth, today: ctx.today });
      else open(tr);
    });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(tr); });
  });
}
