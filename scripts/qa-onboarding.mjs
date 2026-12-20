// End-to-end QA for the first-run wizard / encrypted vault / source manager.
// Always uses an isolated profile; never touches the real user settings.
// Usage: node scripts/qa-onboarding.mjs
//        BALANCE_DOCK_QA_EXE=<packaged exe> node scripts/qa-onboarding.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseAccounts } = require('../src/main/accounts.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagedExe = process.env.BALANCE_DOCK_QA_EXE || '';
const electronExe = packagedExe || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const appArgs = packagedExe ? [] : ['.'];
const cwd = packagedExe ? path.dirname(packagedExe) : root;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const profile = path.join(os.tmpdir(), 'balance-dock-qa-onboarding-profile');
fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(profile, { recursive: true });
const legacyTempPath = path.join(profile, 'legacy-copy-api.txt');
// No legacy file at startup -> behaves like a brand-new computer.
fs.writeFileSync(
  path.join(profile, 'settings.json'),
  JSON.stringify({
    version: 1,
    apiPath: legacyTempPath,
    refreshSec: 300,
    alwaysOnTop: true,
    launchAtLogin: false,
    windowPos: null,
    aliyunEnc: null,
    legacyImportAttempted: false,
  })
);

const apiFilePath = process.env.BALANCE_DOCK_API_FILE || path.join(os.homedir(), 'Desktop', 'api.txt');
const realRecords = parseAccounts(fs.readFileSync(apiFilePath, 'utf8'));
const minimax = realRecords.find((r) => r.provider === 'minimax');
if (!minimax) throw new Error('minimax test key not found in local api.txt');

const port = await freePort();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.BALANCE_DOCK_CAPTURE;
delete env.BALANCE_DOCK_QA_EXE;
delete env.ELECTRON_ENABLE_LOGGING;
env.BALANCE_DOCK_USER_DATA_DIR = profile;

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
  return await waitFor(async () => {
    const list = await listTargets();
    return list.find((t) => t.type === 'page' && t.url.includes('onboarding.html'));
  }, 25000);
}

async function getMainTarget() {
  return await waitFor(async () => {
    const list = await listTargets();
    return list.find((t) => t.type === 'page' && t.url.includes('index.html'));
  }, 15000);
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

try {
  const ob = await connectOnboarding();
  await sleep(700);

  const initial = await ob.evaluate(`({
    title: document.title,
    hero: document.getElementById('heroTitle').textContent,
    providers: [...document.querySelectorAll('#providerGrid .pc-name')].map(n => n.textContent),
    activeRows: document.querySelectorAll('#activeSources .source-row').length,
    emptyShown: !document.getElementById('emptySources').hidden,
    finishDisabled: document.getElementById('btnFinish').disabled,
    legacyHidden: document.getElementById('legacyBanner').hidden,
    vaultErrorHidden: document.getElementById('vaultError').hidden,
    version: document.getElementById('versionLabel').textContent,
    bodyWidth: document.body.clientWidth,
    bodyHeight: document.body.clientHeight
  })`);
  console.log('ONBOARDING_INITIAL', JSON.stringify(initial));
  check('first launch opens the onboarding window', initial.title.includes('余额坞'));
  check('onboarding greets with first-run copy', initial.hero === '把账户余额放到桌面上', initial.hero);
  check('custom endpoint plus five optional presets are offered', initial.providers.length === 6 && initial.providers.includes('自定义余额接口') && initial.providers.includes('DeepSeek') && initial.providers.includes('阿里云 · 通义千问 / 百炼') && initial.providers.includes('蝶祈云中转站'), initial.providers.join(','));
  check('no sources yet and finish disabled', initial.activeRows === 0 && initial.emptyShown && initial.finishDisabled);
  check('fresh profile shows no legacy banner or vault error', initial.legacyHidden && initial.vaultErrorHidden);
  check('no horizontal overflow in onboarding', initial.bodyWidth >= 780, String(initial.bodyWidth));

  // Save preview screenshot of the fresh wizard.
  const shot = await ob.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(path.join(root, 'output', 'onboarding-preview.png'), Buffer.from(shot.data, 'base64'));
  console.log('ONBOARDING_SCREENSHOT output/onboarding-preview.png');

  // Open MiniMax dialog and test validation states.
  await ob.evaluate(`document.querySelector('[data-add-provider="minimax"]').click(); true`);
  await waitFor(async () => (await ob.evaluate(`!document.getElementById('modalBackdrop').hidden`)), 5000);
  const modalTitle = await ob.evaluate(`document.getElementById('modalTitle').textContent`);
  check('provider dialog opens for MiniMax', modalTitle === '添加 MiniMax', modalTitle);

  await ob.evaluate(`document.getElementById('btnModalSubmit').click(); true`);
  await sleep(200);
  let msg = await ob.evaluate(`({hidden: document.getElementById('modalMsg').hidden, text: document.getElementById('modalMsg').textContent})`);
  check('empty key is rejected client-side', !msg.hidden && msg.text.includes('请粘贴'), JSON.stringify(msg));

  await ob.evaluate(`document.getElementById('modalKey').value='not-a-key'; document.getElementById('btnModalSubmit').click(); true`);
  await sleep(250);
  msg = await ob.evaluate(`({hidden: document.getElementById('modalMsg').hidden, text: document.getElementById('modalMsg').textContent})`);
  check('malformed key is rejected client-side', !msg.hidden && msg.text.includes('格式不正确'), JSON.stringify(msg));

  // Real read-only validation and encrypted vault write (isolated profile only).
  await ob.evaluate(`(() => { document.getElementById('modalKey').value=${JSON.stringify(minimax.key)}; document.getElementById('btnModalSubmit').click(); return true; })()`);
  await waitFor(async () => await ob.evaluate(`document.getElementById('modalBackdrop').hidden`), 40000);
  await sleep(500);
  let st = await ob.evaluate(`window.onboarding.getState()`);
  check('valid MiniMax key is verified and saved', st.vault.count === 1 && st.vault.error === null && st.accounts.length === 1 && st.accounts[0].provider === 'minimax', JSON.stringify(st.vault));
  check('new source shows its balance and enables finish', st.accounts[0].status === 'ok' && st.accounts[0].primary.startsWith('-¥') && !(await ob.evaluate(`document.getElementById('btnFinish').disabled`)));
  const vaultRaw = fs.readFileSync(path.join(profile, 'vault.json'), 'utf8');
  check('vault file contains ciphertext only, never the API key', vaultRaw.includes('encrypted') && !vaultRaw.includes(minimax.key) && !vaultRaw.includes('sk-api-'), 'len=' + vaultRaw.length);
  check('settings.json does not contain the API key either', !fs.readFileSync(path.join(profile, 'settings.json'), 'utf8').includes(minimax.key));
  check('MiniMax card becomes active', (await ob.evaluate(`document.querySelector('[data-add-provider="minimax"]').closest('.provider-card').classList.contains('is-active')`)) === true);

  // Duplicate add should be rejected.
  await ob.evaluate(`document.querySelector('[data-add-provider="minimax"]').click(); true`);
  await waitFor(async () => await ob.evaluate(`!document.getElementById('modalBackdrop').hidden`), 5000);
  await ob.evaluate(`(() => { document.getElementById('modalKey').value=${JSON.stringify(minimax.key)}; document.getElementById('btnModalSubmit').click(); return true; })()`);
  await waitFor(async () => await ob.evaluate(`!document.getElementById('modalMsg').hidden`), 15000);
  msg = await ob.evaluate(`document.getElementById('modalMsg').textContent`);
  check('duplicate key is rejected before any network call', msg.includes('已经添加过'), msg);
  await ob.evaluate(`document.getElementById('btnModalClose').click(); true`);
  await sleep(300);

  // Aliyun invalid AccessKey should be rejected without being stored.
  await ob.evaluate(`document.querySelector('[data-add-provider="aliyun"]').click(); true`);
  await waitFor(async () => await ob.evaluate(`!document.getElementById('modalBackdrop').hidden`), 5000);
  const akTitle = await ob.evaluate(`document.getElementById('modalTitle').textContent`);
  check('Aliyun dialog asks for AccessKey only', akTitle === '配置阿里云 AccessKey', akTitle);
  await ob.evaluate(`(() => { document.getElementById('modalAkId').value='LTAI5tFakeAccessKeyForTest'; document.getElementById('modalAkSecret').value='fakeSecretForSignatureTestOnly'; document.getElementById('btnModalSubmit').click(); return true; })()`);
  await waitFor(async () => await ob.evaluate(`!document.getElementById('modalMsg').hidden`), 30000);
  msg = await ob.evaluate(`document.getElementById('modalMsg').textContent`);
  st = await ob.evaluate(`window.onboarding.getState()`);
  check('invalid AccessKey shows a friendly error and is not stored', msg.includes('AccessKey ID 无效') && st.aliyun.configured === false, msg);
  check('Aliyun source is not added by the failed attempt', !st.accounts.some((a) => a.provider === 'aliyun'));
  await ob.evaluate(`document.getElementById('btnModalCancel').click(); true`);
  await sleep(300);

  // Finish first-run onboarding; the main widget should become visible with the added source.
  await ob.evaluate(`document.getElementById('btnFinish').click(); true`);
  await waitFor(async () => {
    const list = await listTargets();
    return !list.some((t) => t.type === 'page' && t.url.includes('onboarding.html'));
  }, 15000);

  const mainTarget = await getMainTarget();
  main = await connect(mainTarget.webSocketDebuggerUrl);
  await waitFor(async () => {
    const r = await main.evaluate(`({rows: document.querySelectorAll('#accounts .account-row').length, hidden: document.getElementById('mainView').hidden})`);
    return r.rows === 1 && r.hidden === false ? r : null;
  }, 15000);
  await sleep(1200);
  const mainView = await main.evaluate(`({
    rows: [...document.querySelectorAll('#accounts .account-row')].map(r => ({name:r.querySelector('.acct-name')?.textContent, value:r.querySelector('.acct-value')?.textContent})),
    visibility: document.visibilityState,
    mainHidden: document.getElementById('mainView').hidden,
    settingsHidden: document.getElementById('settingsView').hidden
  })`);
  check('finishing onboarding reveals the widget with the added source', mainView.rows.length === 1 && mainView.rows[0].name === 'MiniMax' && mainView.rows[0].value.startsWith('-¥') && mainView.visibility === 'visible', JSON.stringify(mainView));

  // Reopen the source manager from the main renderer (same path as the settings button).
  fs.copyFileSync(apiFilePath, legacyTempPath);
  await main.evaluate(`window.dock.openOnboarding(); true`);
  await sleep(500);
  const ob2 = await connectOnboarding();
  await sleep(700);
  await waitFor(async () => {
    const s = await ob2.evaluate(`window.onboarding.getState()`);
    return s.legacy && s.legacy.importableCount > 0 ? s : null;
  }, 10000);
  const manageState = await ob2.evaluate(`(async()=>{const s=await window.onboarding.getState();return {mode:s.mode, vault:s.vault, legacy:s.legacy, accounts:s.accounts.length, bannerHidden:document.getElementById('legacyBanner').hidden, hero:document.getElementById('heroTitle').textContent};})()`);
  console.log('MANAGER_STATE', JSON.stringify({ mode: manageState.mode, vault: manageState.vault, legacy: { importableCount: manageState.legacy.importableCount, count: manageState.legacy.count }, accounts: manageState.accounts, hero: manageState.hero }));
  check('manage mode is used when reopened from the widget', manageState.mode === 'manage' && manageState.hero === '管理你的余额来源');
  check('legacy api.txt is detected with importable keys', manageState.bannerHidden === false && manageState.legacy.importableCount === 7, JSON.stringify(manageState.legacy));
  await ob2.evaluate(`document.getElementById('btnImportLegacy').click(); true`);
  await waitFor(async () => {
    const s = await ob2.evaluate(`window.onboarding.getState()`);
    return s.vault.count === 8 ? s : null;
  }, 30000);
  st = await ob2.evaluate(`window.onboarding.getState()`);
  check('legacy import merges keys into encrypted vault and keeps existing MiniMax', st.vault.count === 8 && st.accounts.length === 6, JSON.stringify(st.vault));
  const vaultRaw2 = fs.readFileSync(path.join(profile, 'vault.json'), 'utf8');
  check('imported keys stay encrypted on disk', vaultRaw2.includes('encrypted') && !vaultRaw2.includes('sk-'));
  check('legacy source file was not deleted or modified by import', fs.existsSync(legacyTempPath) && fs.readFileSync(legacyTempPath, 'utf8') === fs.readFileSync(apiFilePath, 'utf8'));

  // Remove MiniMax via source manager (native confirm dialog accepted via CDP).
  await waitFor(async () => (await ob2.evaluate(`!document.getElementById('btnFinish').disabled`)), 10000);
  const beforeRemove = await ob2.evaluate(`document.querySelectorAll('#activeSources .source-row').length`);
  await ob2.evaluate(`document.querySelector('.remove-btn[data-provider="minimax"]').click(); true`);
  await waitFor(async () => {
    try {
      const s = await ob2.evaluate(`window.onboarding.getState()`);
      return s.vault.count === 7 && s.accounts.length === 5 ? s : null;
    } catch {
      return null;
    }
  }, 15000);
  st = await ob2.evaluate(`window.onboarding.getState()`);
  check('remove source asks for confirmation and removes its keys', dialogEvents >= 1 && st.vault.count === 7 && !st.accounts.some((a) => a.provider === 'minimax') && beforeRemove === 6, `dialogs=${dialogEvents} vault=${st.vault.count} accounts=${st.accounts.length}`);

  // Close the manager and the app.
  await ob2.evaluate(`document.getElementById('btnFinish').click(); true`);
  await sleep(800);
  if (main) await main.evaluate(`window.dock.close(); true`).catch(() => {});
  await sleep(700);
  console.log(`\nONBOARDING_QA passed=${passed} failed=${failed}`);
} catch (err) {
  failed++;
  console.error('ONBOARDING_QA_ERROR', err && err.stack ? err.stack : err);
} finally {
  try { onboarding?.close(); } catch {}
  try { main?.close(); } catch {}
  await sleep(500);
  if (child.exitCode === null) {
    try { child.kill(); } catch {}
    await sleep(500);
  }
  // Remove the temp profile: it contains a copy of real API keys used for the legacy import test.
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  if (logs.trim()) console.log('--- electron logs ---\n' + logs.slice(-3000));
  process.exit(failed ? 1 : 0);
}
