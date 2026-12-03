// IndexedDB storage via Dexie. All data stays in this browser; nothing is sent anywhere.
import Dexie from '../vendor/dexie.mjs';
import { todayISO, monthRange } from './calc.js';
import { BANK_HOLIDAYS, DEFAULT_BANK_HOLIDAY_REGION } from './bank-holidays.js';

export const db = new Dexie('timesheet');

// Schema changes: add a new db.version(n+1) block with an upgrade() function.
// Never edit an existing version block once it has shipped.
db.version(1).stores({
  entries: '++id, date',   // { id, date, start, end, breakMins, note }
  daysOff: '&date',        // { date, type: 'holiday' | 'sick' | 'bank', name?, auto? }
  settings: '&key',        // { key, value }
});

export const BACKUP_FORMAT = 'timesheet-backup';
export const BACKUP_VERSION = 1;

export function defaultConfig() {
  return {
    rules: [{ from: '2000-01-01', hoursPerWeek: 22, workDays: [2, 3, 4, 5] }],
    weekStart: 1,
    openingDate: monthRange(todayISO()).from,
    openingBalanceMins: 0,
    display: 'hm',
  };
}

export async function getConfig() {
  const row = await db.settings.get('config');
  return { ...defaultConfig(), ...(row?.value || {}) };
}

export async function saveConfig(config) {
  await db.settings.put({ key: 'config', value: config });
}

export async function getMeta(key) {
  return (await db.settings.get(`meta:${key}`))?.value;
}
export async function setMeta(key, value) {
  await db.settings.put({ key: `meta:${key}`, value });
}

export async function loadAll() {
  const [entries, daysOff, config] = await Promise.all([
    db.entries.toArray(), db.daysOff.toArray(), getConfig(),
  ]);
  return { entries, daysOff, config };
}

export async function saveEntry(e) {
  const clean = {
    date: e.date, start: e.start, end: e.end,
    breakMins: Number(e.breakMins) || 0, note: (e.note || '').trim(),
  };
  if (e.id) {
    await db.entries.update(e.id, clean);
    return e.id;
  }
  return db.entries.add(clean);
}

export const deleteEntry = (id) => db.entries.delete(id);

export async function setDayOff(date, type) {
  // Setting a day by hand drops the `auto` flag, so changing region won't undo her choice.
  if (type) await db.daysOff.put({ date, type });
  else await db.daysOff.delete(date);
}

/**
 * Switches the pre-filled bank holidays to `region` (a key of BANK_HOLIDAYS, or '' for none).
 * Only touches days that were filled in automatically; days she has set herself are left alone.
 */
export async function applyBankHolidays(region) {
  const events = BANK_HOLIDAYS[region]?.events || [];
  await db.transaction('rw', db.daysOff, db.settings, async () => {
    await db.daysOff.filter((d) => d.auto === true).delete();
    const taken = new Set(await db.daysOff.toCollection().primaryKeys());
    await db.daysOff.bulkPut(events.filter(([date]) => !taken.has(date))
      .map(([date, name]) => ({ date, type: 'bank', name, auto: true })));
    await db.settings.put({ key: 'meta:bankHolidayRegion', value: region });
  });
}

/** On first run, pre-fill bank holidays for the default region. */
export async function ensureBankHolidays() {
  if ((await getMeta('bankHolidayRegion')) === undefined) {
    await applyBankHolidays(DEFAULT_BANK_HOLIDAY_REGION);
  }
}

export async function exportBackup() {
  const [entries, daysOff, settings] = await Promise.all([
    db.entries.toArray(), db.daysOff.toArray(), db.settings.toArray(),
  ]);
  return {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date().toISOString(),
    entries, daysOff, settings: settings.filter((s) => !s.key.startsWith('meta:')),
  };
}

/** Replaces all data with the backup's. Throws if the file isn't a backup. */
export async function restoreBackup(data) {
  if (data?.format !== BACKUP_FORMAT || !Array.isArray(data.entries) || !Array.isArray(data.daysOff)) {
    throw new Error("That file doesn't look like a timesheet backup.");
  }
  if (data.version > BACKUP_VERSION) {
    throw new Error('That backup is from a newer version of the app. Reload to update first.');
  }
  await db.transaction('rw', db.entries, db.daysOff, db.settings, async () => {
    await db.entries.clear();
    await db.daysOff.clear();
    const metas = (await db.settings.toArray()).filter((s) => s.key.startsWith('meta:'));
    await db.settings.clear();
    await db.entries.bulkAdd(data.entries);
    await db.daysOff.bulkAdd(data.daysOff);
    await db.settings.bulkPut([...(data.settings || []), ...metas]);
  });
}
