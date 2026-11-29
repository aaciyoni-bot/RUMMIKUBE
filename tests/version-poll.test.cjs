const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const script = html.match(/window\.__APP_VER = '[^']+';[\s\S]*?\n        \}\)\(\);/)[0];
const version = fs.readFileSync(path.join(root, 'version.txt'), 'utf8').trim();

test('poll the small release marker once, and defer updates during play', async () => {
  let poll, finishFetch;
  let requests = 0;
  const targets = [];
  const document = { hidden: false, body: null, addEventListener() {} };
  const window = {};
  vm.runInNewContext(script, {
    window, document, navigator: {}, setInterval() {},
    setTimeout(fn) { poll = fn; },
    fetch(url, options) {
      assert.equal(url, './version.txt');
      assert.equal(options.cache, 'no-store');
      requests++;
      return new Promise(resolve => { finishFetch = text => resolve({ ok: true, text: async () => text }); });
    },
    sessionStorage: { getItem() {}, setItem(key, value) { targets.push(value); } }
  });
  assert.equal(window.__APP_VER, version);
  const first = poll();
  await poll();
  assert.equal(requests, 1);
  finishFetch(version);
  await first;
  assert.deepEqual(targets, []);

  const nextVersion = 'v' + (Number(version.slice(1)) + 1);
  const inFlight = poll();
  window.__inLiveGame = true;
  finishFetch(nextVersion);
  await inFlight;
  await poll();
  assert.equal(requests, 2);
  assert.deepEqual(targets, []);
  window.__inLiveGame = false;
  document.hidden = true;
  await poll();
  assert.equal(requests, 2);
  document.hidden = false;
  const afterPlay = poll();
  finishFetch(nextVersion);
  await afterPlay;
  assert.deepEqual(targets, [nextVersion]);
});
