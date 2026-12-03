// Small DOM helpers shared by the views.
import { exportBackup, setMeta } from './db.js';
import { todayISO } from './calc.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** CSS class for a +/- figure. */
export const signClass = (m) => (m == null ? '' : m > 0 ? 'pos' : m < 0 ? 'neg' : 'zero');

let toastTimer;
export function toast(msg, kind = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, kind === 'error' ? 5000 : 2500);
}

export function downloadText(filename, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadBackup() {
  const data = await exportBackup();
  downloadText(`timesheet-backup-${todayISO()}.json`, JSON.stringify(data, null, 1));
  await setMeta('lastBackup', new Date().toISOString());
}

/** A stat tile. */
export function stat(label, value, cls = '', sub = '') {
  return `<div class="stat ${cls}"><div class="stat-label">${esc(label)}</div>
    <div class="stat-value">${esc(value)}</div>${sub ? `<div class="stat-sub">${esc(sub)}</div>` : ''}</div>`;
}
