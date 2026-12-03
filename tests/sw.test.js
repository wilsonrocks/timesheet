import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

test('every app file is precached by the service worker', () => {
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const assets = new Set([...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]));
  const files = ['js', 'css', 'vendor', 'icons'].flatMap((d) => walk(join(root, d)))
    .map((p) => relative(root, p));
  for (const f of [...files, 'index.html', 'manifest.webmanifest']) {
    assert.ok(assets.has(f), `${f} is missing from ASSETS in sw.js`);
  }
  for (const a of assets) {
    if (a) assert.ok(statSync(join(root, a), { throwIfNoEntry: false }), `sw.js lists ${a}, which doesn't exist`);
  }
});
