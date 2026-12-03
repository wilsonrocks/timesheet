import { loadAll, getMeta, ensureBankHolidays } from './db.js';
import { makeModel, todayISO, fmtMins } from './calc.js';
import { esc, toast, downloadBackup } from './ui.js';
import * as log from './views/log.js';
import * as summary from './views/summary.js';
import * as settings from './views/settings.js';

const views = { log, summary, settings };
const root = document.getElementById('view');
const banners = document.getElementById('banners');

// Shared context handed to every view.
const ctx = {
  data: null, config: null, model: null, today: todayISO(), swVersion: null, swReg: null,
  fmt: (m, signed = false) => fmtMins(m, ctx.config?.display, signed),
  refresh, navigate, toast,
};

function currentView() {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0];
  return views[name] ? name : 'log';
}

function navigate(name) {
  if (location.hash === `#/${name}`) render();
  else location.hash = `#/${name}`;
}

function render() {
  const name = currentView();
  document.querySelectorAll('[data-nav]').forEach((a) =>
    a.classList.toggle('active', a.dataset.nav === name));
  const el = document.createElement('div');
  el.className = `view view-${name}`;
  try {
    views[name].render(el, ctx);
  } catch (err) {
    console.error(err);
    el.innerHTML = `<p class="error">Something went wrong showing this page: ${esc(err.message)}</p>`;
  }
  root.replaceChildren(el);
}

async function refresh() {
  ctx.today = todayISO();
  ctx.data = await loadAll();
  ctx.config = ctx.data.config;
  ctx.model = makeModel(ctx.data);
  render();
  backupNudge();
}

// ---------- Banners ----------

function setBanner(id, html, onClick) {
  let el = document.getElementById(id);
  if (!html) { el?.remove(); return; }
  if (!el) {
    el = Object.assign(document.createElement('div'), { id, className: 'banner' });
    banners.append(el);
  }
  el.innerHTML = html;
  el.querySelector('button')?.addEventListener('click', onClick);
}

async function backupNudge() {
  if (!ctx.data.entries.length) return setBanner('backup-banner', null);
  const last = await getMeta('lastBackup');
  const days = last ? Math.floor((Date.now() - new Date(last)) / 86400000) : null;
  if (days !== null && days < 30) return setBanner('backup-banner', null);
  setBanner('backup-banner',
    `<span>Your hours are only stored in this browser. ${last ? `Last backup was ${days} days ago.` : "You haven't made a backup yet."}</span>
     <button type="button">Download backup</button>`,
    async () => { await downloadBackup(); toast('Backup downloaded'); backupNudge(); });
}

// ---------- Service worker: offline + remote updates ----------

async function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // On a local dev server, skip the offline cache so edits show up on a normal reload,
  // and remove any service worker / cache left over from earlier visits.
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('timesheet-')).map((k) => caches.delete(k)));
    return;
  }
  const reg = await navigator.serviceWorker.register('./sw.js');
  ctx.swReg = reg;
  let userAskedToUpdate = false;

  const offerUpdate = (worker) => setBanner('update-banner',
    '<span>A new version of the app is available.</span><button type="button">Update now</button>',
    () => { userAskedToUpdate = true; worker.postMessage({ type: 'SKIP_WAITING' }); });

  if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(worker);
    });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (userAskedToUpdate) location.reload();
  });

  // Check for updates on load, whenever the tab comes back into view, and hourly.
  const check = () => reg.update().catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  setInterval(check, 60 * 60 * 1000);

  ctx.swVersion = await askVersion();
  if (currentView() === 'settings') render();
}

async function askVersion() {
  const ctl = (await navigator.serviceWorker.ready).active;
  if (!ctl) return null;
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => resolve(e.data);
    ctl.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
    setTimeout(() => resolve(null), 1000);
  });
}

// ---------- Boot ----------

window.addEventListener('hashchange', render);
document.addEventListener('visibilitychange', () => {
  // If the app has been left open past midnight, roll "today" forward.
  if (document.visibilityState === 'visible' && todayISO() !== ctx.today) refresh();
});

navigator.storage?.persist?.().catch(() => {});
ensureBankHolidays().then(refresh).catch((err) => {
  console.error(err);
  root.innerHTML = `<p class="error">Couldn't open the local database: ${esc(err.message)}.
    Private browsing windows can block storage; try a normal window.</p>`;
});
setupServiceWorker().catch((err) => console.warn('Service worker not registered:', err));
