// End-to-end QA for arbitrary HTTPS JSON balance sources (no real vendor or key used).
// Usage: node scripts/qa-custom-source.mjs
//        BALANCE_DOCK_QA_EXE=<packaged exe> node scripts/qa-custom-source.mjs
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagedExe = process.env.BALANCE_DOCK_QA_EXE || '';
const electronExe = packagedExe || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const appArgs = packagedExe ? [] : ['.'];
const cwd = packagedExe ? path.dirname(packagedExe) : root;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const openssl = process.env.OPENSSL_PATH || 'openssl';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`PASS ${name}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`);
  }
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function waitFor(fn, timeoutMs = 30000, interval = 250) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await sleep(interval);
  }
  throw new Error('waitFor timeout: ' + (lastErr ? lastErr.message : ''));
}

function connect(wsUrl, onEvent) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    ws.addEventListener('open', () => {
      const send = (method, params = {}) =>
        new Promise((res, rej) => {
          const id = nextId++;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.rej(new Error(msg.error.message));
          else p.res(msg.result);
        } else if (msg.method && onEvent) {
          onEvent(msg.method, msg.params, send);
        }
      });
      const evaluate = async (expression) => {
        const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
        if (res.exceptionDetails) throw new Error('evaluate: ' + JSON.stringify(res.exceptionDetails).slice(0, 500));
        return res.result.value;
      };
      resolve({ ws, send, evaluate, close: () => ws.close() });
    });
    ws.addEventListener('error', reject, { once: true });
  });
}

const profile = path.join(os.tmpdir(), 'balance-dock-qa-custom-profile');
fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(profile, { recursive: true });
fs.writeFileSync(
  path.join(profile, 'settings.json'),
  JSON.stringify({
    version: 1,
    apiPath: path.join(profile, 'missing-api.txt'),
    refreshSec: 300,
    alwaysOnTop: true,
    launchAtLogin: false,
    windowPos: null,
    aliyunEnc: null,
    legacyImportAttempted: true,
  })
);

const mockPort = await freePort();
const certDir = path.join(profile, 'tls');
fs.mkdirSync(certDir, { recursive: true });
const keyPath = path.join(certDir, 'key.pem');
const certPath = path.join(certDir, 'cert.pem');
const gen = spawnSync(
  openssl,
  ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'],
  { encoding: 'utf8', windowsHide: true }
);
if (gen.status !== 0) throw new Error('openssl failed: ' + (gen.stderr || gen.error));

let requestCount = 0;
const mock = https.createServer(
  { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
  (req, res) => {
    requestCount += 1;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/balance' && req.headers.authorization === 'Bearer demo-key-for-balance') {
      res.end(JSON.stringify({ code: 0, data: { remaining: '128.50', currency: 'USD' } }));
      return;
    }
    if (req.url === '/wallet' && req.headers['x-api-key'] === 'demo-key-for-wallet') {
      res.end(JSON.stringify({ wallet: { credits: 4200 }, debug: 'must-not-appear-in-errors' }));
      return;
    }
    res.statusCode = 401;
    res.end(JSON.stringify({ error: 'demo mock: bad credentials' }));
  }
);
await new Promise((resolve) => mock.listen(mockPort, '127.0.0.1', resolve));
const baseUrl = `https://127.0.0.1:${mockPort}`;

const port = await freePort();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.BALANCE_DOCK_CAPTURE;
delete env.BALANCE_DOCK_CAPTURE_VIEW;
delete env.BALANCE_DOCK_QA_EXE;
delete env.BALANCE_DOCK_USER_DATA_DIR;
env.BALANCE_DOCK_USER_DATA_DIR = profile;
env.NODE_EXTRA_CA_CERTS = certPath;

let logs = '';
const child = spawn(electronExe, [`--remote-debugging-port=${port}`, '--remote-allow-origins=*', ...appArgs], {
  cwd,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => (logs += b.toString()));
child.stderr.on('data', (b) => (logs += b.toString()));

let onboarding = null;
let main = null;
let dialogEvents = 0;

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  return await res.json();
}
async function getOnboardingTarget() {
  return await waitFor(async () => (await listTargets()).find((t) => t.type === 'page' && t.url.includes('onboarding.html')), 25000);
}
async function getMainTarget() {
  return await waitFor(async () => (await listTargets()).find((t) => t.type === 'page' && t.url.includes('index.html')), 15000);
}
async function connectOnboarding() {
  const target = await getOnboardingTarget();
  const conn = await connect(target.webSocketDebuggerUrl, (method, params, send) => {
    if (method === 'Page.javascriptDialogOpening') {
      dialogEvents += 1;
      send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    }
  });
  await conn.send('Page.enable');
  onboarding = conn;
  await waitFor(async () => (await conn.evaluate(`document.querySelectorAll('#providerGrid .provider-card').length`)) === 6, 15000);
  return conn;
}
async function fillAndSubmit(ob, payload) {
  await ob.evaluate(`document.querySelector('[data-add-provider="custom-new"]').click(); true`);
  await waitFor(async () => await ob.evaluate(`!document.getElementById('modalBackdrop').hidden`), 5000);
  await ob.evaluate(`(() => {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set('modalCustomName', ${JSON.stringify(payload.name)});
    set('modalCustomUrl', ${JSON.stringify(payload.url)});
    set('modalCustomKey', ${JSON.stringify(payload.secret)});
    set('modalCustomHeader', ${JSON.stringify(payload.header || 'Authorization')});
    set('modalCustomPrefix', ${JSON.stringify(payload.prefix ?? 'Bearer ')});
    set('modalCustomPath', ${JSON.stringify(payload.path || '')});
    set('modalCustomCurrency', ${JSON.stringify(payload.currency || 'CNY')});
    set('modalCustomScale', ${JSON.stringify(String(payload.scale ?? 1))});
    set('modalCustomNote', ${JSON.stringify(payload.note || '')});
    document.getElementById('btnModalSubmit').click();
    return true;
  })()`);
}
async function waitSubmit(ob, timeout = 40000) {
  return await waitFor(async () => {
    const r = await ob.evaluate(`({hidden: document.getElementById('modalBackdrop').hidden, msgHidden: document.getElementById('modalMsg').hidden, msg: document.getElementById('modalMsg').textContent, busy: document.getElementById('btnModalSubmit').disabled})`);
    if (r.hidden) return { ok: true };
    if (!r.msgHidden && !r.busy) return { ok: false, message: r.msg };
    return null;
  }, timeout);
}

try {
  const ob = await connectOnboarding();
  await sleep(700);
  const initial = await ob.evaluate(`({providers:[...document.querySelectorAll('#providerGrid .pc-name')].map(n=>n.textContent), desc:[...document.querySelectorAll('#providerGrid .pc-desc')].map(n=>n.textContent)})`);
  check('custom balance endpoint is the first offered source', initial.providers[0] === '自定义余额接口', initial.providers.join(','));
  check('onboarding offers custom endpoint plus optional presets', initial.providers.length === 6 && initial.providers.includes('自定义余额接口'), String(initial.providers.length));

  // 1) auto-detect nested data.remaining + Bearer token, user explicitly chooses CNY though mock says USD.
  await fillAndSubmit(ob, { name: '星海算力', url: `${baseUrl}/balance`, secret: 'demo-key-for-balance', currency: 'CNY', note: '虚构演示来源 · 非真实数据' });
  let result = await waitSubmit(ob);
  check('custom balance endpoint validates and saves', result.ok, result.message);
  let st = await ob.evaluate(`window.onboarding.getState()`);
  check('custom source appears as one grouped row with mock balance', st.accounts.length === 1 && st.accounts[0].provider.startsWith('custom:') && st.accounts[0].displayName === '星海算力' && st.accounts[0].primary === '¥128.50', JSON.stringify(st.accounts));
  check('custom credential and config are encrypted on disk', (() => { const raw = fs.readFileSync(path.join(profile, 'vault.json'), 'utf8'); return raw.includes('encrypted') && !raw.includes('demo-key-for-balance') && !raw.includes('星海算力') && !raw.includes('127.0.0.1'); })());

  // 2) manual JSON path, x-api-key header, empty prefix, scale 0.01, USD.
  await fillAndSubmit(ob, { name: 'Northwind AI', url: `${baseUrl}/wallet`, secret: 'demo-key-for-wallet', header: 'x-api-key', prefix: '', path: 'wallet.credits', currency: 'USD', scale: 0.01, note: '演示工作区' });
  result = await waitSubmit(ob);
  check('manual JSON path + custom header + scale validates', result.ok, result.message);
  st = await ob.evaluate(`window.onboarding.getState()`);
  const nw = st.accounts.find((a) => a.displayName === 'Northwind AI');
  check('USD custom source keeps its own currency and scaled amount', nw && nw.primary === '$42.00' && nw.currency === 'USD' && nw.sub === '演示工作区', JSON.stringify(nw));
  check('two custom sources are saved independently', st.accounts.length === 2 && st.vault.count === 2, JSON.stringify(st.vault));

  // 3) wrong JSON path should show helpful error and not store the source/credential.
  await fillAndSubmit(ob, { name: '坏路径测试', url: `${baseUrl}/wallet`, secret: 'demo-key-for-wallet', header: 'x-api-key', prefix: '', path: 'wallet.missing', currency: 'CNY' });
  result = await waitSubmit(ob);
  check('missing JSON path fails with a friendly error', !result.ok && result.message.includes('wallet.missing'), result.message || 'unexpected success');
  check('error does not echo arbitrary response values', !String(result.message).includes('must-not-appear-in-errors'), String(result.message));
  check('failed custom source is not persisted', (await ob.evaluate(`window.onboarding.getState().then(s => s.vault.count)`)) === 2);
  await ob.evaluate(`document.getElementById('btnModalCancel').click(); true`);
  await sleep(300);

  // 4) non-HTTPS URL is rejected client -> main side before any key is stored.
  await fillAndSubmit(ob, { name: '明文地址', url: 'http://example.test/balance', secret: 'demo-key' });
  result = await waitSubmit(ob);
  check('plain HTTP custom endpoint is rejected', !result.ok && result.message.includes('HTTPS'), result.message || 'unexpected success');
  await ob.evaluate(`document.getElementById('btnModalCancel').click(); true`);
  await sleep(300);

  // 5) close onboarding -> widget shows both fictional sources.
  await ob.evaluate(`document.getElementById('btnFinish').click(); true`);
  await waitFor(async () => !(await listTargets()).some((t) => t.type === 'page' && t.url.includes('onboarding.html')), 15000);
  const mainTarget = await getMainTarget();
  main = await connect(mainTarget.webSocketDebuggerUrl);
  await waitFor(async () => {
    const r = await main.evaluate(`({rows: document.querySelectorAll('#accounts .account-row').length, hidden: document.getElementById('mainView').hidden})`);
    return r.rows === 2 && r.hidden === false ? r : null;
  }, 20000);
  await sleep(1000);
  const mainView = await main.evaluate(`({
    rows: [...document.querySelectorAll('#accounts .account-row')].map(r => ({name:r.querySelector('.acct-name')?.textContent, value:r.querySelector('.acct-value')?.textContent, cls:r.className})),
    hero: document.getElementById('heroAmount')?.textContent || document.querySelector('.hero-amount')?.textContent || '',
    visibility: document.visibilityState
  })`);
  check('widget renders both custom sources with mock values', mainView.rows.length === 2 && mainView.rows.some((r) => r.name === '星海算力' && r.value === '¥128.50') && mainView.rows.some((r) => r.name === 'Northwind AI' && r.value === '$42.00'), JSON.stringify(mainView));

  // 6) remove one custom source from manager (with confirmation dialog accepted).
  await main.evaluate(`window.dock.openOnboarding(); true`);
  await sleep(500);
  const ob2 = await connectOnboarding();
  await sleep(500);
  const providerId = await ob2.evaluate(`document.querySelector('.remove-btn[data-name="星海算力"]').dataset.provider`);
  await ob2.evaluate(`document.querySelector('.remove-btn[data-name="星海算力"]').click(); true`);
  await waitFor(async () => {
    try {
      const s = await ob2.evaluate(`window.onboarding.getState()`);
      return s.accounts.length === 1 && s.vault.count === 1 && !s.accounts.some((a) => a.displayName === '星海算力') ? s : null;
    } catch { return null; }
  }, 15000);
  st = await ob2.evaluate(`window.onboarding.getState()`);
  check('removing a custom source prompts and deletes its config + key', dialogEvents >= 1 && st.accounts.length === 1 && st.accounts[0].displayName === 'Northwind AI' && st.vault.count === 1 && providerId.startsWith('custom:'), `dialogs=${dialogEvents}`);
  const rawAfter = fs.readFileSync(path.join(profile, 'vault.json'), 'utf8');
  check('remaining vault has no plaintext key or custom source name', rawAfter.includes('encrypted') && !rawAfter.includes('demo-key-for-wallet') && !rawAfter.includes('Northwind AI'));

  await ob2.evaluate(`document.getElementById('btnFinish').click(); true`);
  await sleep(800);
  if (main) await main.evaluate(`window.dock.close(); true`).catch(() => {});
  await sleep(500);
  check('mock endpoint was reached', requestCount >= 2 && requestCount <= 12, 'requests=' + requestCount);
  console.log(`\nCUSTOM_QA passed=${passed} failed=${failed}`);
} catch (err) {
  failed++;
  console.error('CUSTOM_QA_ERROR', err && err.stack ? err.stack : err);
} finally {
  try { onboarding?.close(); } catch {}
  try { main?.close(); } catch {}
  await sleep(500);
  if (child.exitCode === null) {
    try { child.kill(); } catch {}
    await sleep(500);
  }
  try { mock.close(); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  if (logs.trim()) console.log('--- electron logs ---\n' + logs.slice(-2500));
  process.exit(failed ? 1 : 0);
}
