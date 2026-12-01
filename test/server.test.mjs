import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

test('local server serves its UI and rejects invalid data requests', async t => {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', SYSTEMBOLAGET_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out')), 5000);
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Server exited: ${code}`)));
    child.stdout.on('data', chunk => {
      const match = String(chunk).match(/http:\/\/localhost:(\d+)/);
      if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); }
    });
  });
  const home = await fetch(base);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<html lang="sv">/);
  const css = await fetch(base + '/style.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  const listModule = await fetch(base + '/wine-list.js');
  assert.equal(listModule.status, 200);
  assert.match(listModule.headers.get('content-type'), /text\/javascript/);
  const status = await (await fetch(base + '/api/status')).json();
  assert.equal(status.refresh.running, false);
  assert.ok('activeRegistry' in status);
  assert.equal((await fetch(base + '/api/wines?storeId=..%2Fdata')).status, 400);
  assert.equal((await fetch(base + '/api/wines?storeId=9999')).status, 404);
  assert.equal((await fetch(base + '/api/placement?storeId=0165&productId=bad')).status, 400);
  assert.equal((await fetch(base + '/api/placement?storeId=9999&productId=3959')).status, 404);
  const otherStatus = await (await fetch(base + '/api/status?storeId=0102')).json();
  assert.equal(otherStatus.refresh.storeId, '0102');
  assert.equal(otherStatus.refresh.running, false);
  assert.equal((await fetch(base + '/.env')).status, 404);
  assert.equal((await fetch(base + '/api/load?page=invalid', { method: 'POST' })).status, 400);
  assert.equal((await fetch(base + '/api/load', { method: 'POST', headers: { Origin: 'https://example.com' } })).status, 403);
});
