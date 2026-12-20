// Interactive QA for the dev build: drives the real renderer through Chromium
// DevTools Protocol and checks the real IPC / settings / provider paths.
// Usage: node scripts/qa-e2e.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagedExe = process.env.BALANCE_DOCK_QA_EXE || '';
const electronExe = packagedExe || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const appArgs = packagedExe ? [] : ['.'];
const cwd = packagedExe ? path.dirname(packagedExe) : root;
async function freePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}
const port = process.env.BALANCE_DOCK_QA_PORT ? Number(process.env.BALANCE_DOCK_QA_PORT) : await freePort();
// Always test against an isolated profile so the user's real settings
// (window position, pin state, AccessKey, refresh interval) are never touched.
const userData = path.join(os.tmpdir(), 'balance-dock-qa-profile');
fs.rmSync(userData, { recursive: true, force: true });
const settingsFile = path.join(userData, 'settings.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.BALANCE_DOCK_CAPTURE;
delete env.BALANCE_DOCK_CAPTURE_VIEW;
delete env.ELECTRON_ENABLE_LOGGING;
env.BALANCE_DOCK_USER_DATA_DIR = userData;

let logs = '';
const child = spawn(
  electronExe,
  [`--remote-debugging-port=${port}`, '--remote-allow-origins=*', ...appArgs],
  { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }
);
child.stdout.on('data', (b) => (logs += b.toString()));
child.stderr.on('data', (b) => (logs += b.toString()));

async function waitFor(fn, timeoutMs = 30000, interval = 200) {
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

let ws;
let nextId = 1;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (res.exceptionDetails) {
    throw new Error('evaluate: ' + JSON.stringify(res.exceptionDetails).slice(0, 500));
  }
  return res.result.value;
}
async function waitExpr(expression, timeoutMs = 30000) {
  return waitFor(async () => await evaluate(expression), timeoutMs);
}
async function waitIdle() {
  await waitExpr(
    `(async()=>{const s=await window.dock.getState();return !s.refreshing && s.lastRefreshFinishedAt>0})()`,
    40000
  );
  await sleep(200);
}

try {
  const target = await waitFor(async () => {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    const list = await res.json();
    return list.find((t) => t.type === 'page' && t.url.includes('index.html'));
  }, 30000);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    }
  });
  await send('Runtime.enable');

  // ── Initial main view ────────────────────────────────────────────────
  await waitIdle();
  // The window height is applied asynchronously after the last DOM render.
  await waitFor(
    async () => await evaluate(`Math.abs(window.innerHeight - document.getElementById('card').offsetHeight) <= 1`),
    5000
  ).catch(() => {});
  const initial = await evaluate(`({
    title: document.title,
    mainHidden: document.getElementById('mainView').hidden,
    settingsHidden: document.getElementById('settingsView').hidden,
    rows: [...document.querySelectorAll('#accounts .account-row')].map(r => ({
      name: r.querySelector('.acct-name')?.textContent,
      sub: r.querySelector('.acct-sub')?.textContent,
      value: r.querySelector('.acct-value')?.textContent,
      id: r.dataset.id,
      cls: r.className,
      title: r.title
    })),
    hero: document.getElementById('heroAmount').textContent,
    pill: document.getElementById('syncText').textContent,
    platforms: document.getElementById('heroPlatforms').textContent,
    count: document.getElementById('heroCount').textContent,
    innerHeight: window.innerHeight,
    cardHeight: document.getElementById('card').offsetHeight,
    dpr: window.devicePixelRatio,
    bodyWidth: document.body.clientWidth,
    docScrollWidth: document.documentElement.scrollWidth
  })`);
  const groupedState = await evaluate(`(async()=>{
    const s = await window.dock.getState();
    return {
      summary: s.summary,
      vault: s.vault,
      groups: s.accounts.map(a => ({
        id: a.id, displayName: a.displayName, provider: a.provider, keyCount: a.keyCount,
        keyHints: a.keyHints, status: a.status, primary: a.primary, currency: a.currency,
        badges: a.badges, sub: a.sub
      }))
    };
  })()`);
  console.log('INITIAL', JSON.stringify(initial, null, 2));
  console.log('GROUPED_STATE', JSON.stringify(groupedState, null, 2));
  check('widget uses the main view at startup', initial.mainHidden === false && initial.settingsHidden === true);
  check('six grouped sources are rendered instead of eight raw keys', initial.rows.length === 6, `got ${initial.rows.length}`);
  check(
    'rows are ordered by source with 蝶祈云 included',
    initial.rows.map((r) => r.name).join('|') === 'DeepSeek|Kimi|阿里云|MiniMax|蝶祈云|天大智算',
    initial.rows.map((r) => r.name).join('|')
  );
  check('window height matches auto measured card height', Math.abs(initial.innerHeight - initial.cardHeight) <= 1, `${initial.innerHeight} vs ${initial.cardHeight}`);
  check('no horizontal overflow', initial.docScrollWidth <= initial.bodyWidth, `${initial.docScrollWidth} > ${initial.bodyWidth}`);
  check('DeepSeek row merges both keys into one CNY amount', initial.rows[0].value.startsWith('¥') && groupedState.groups[0].keyCount === 2 && groupedState.groups[0].keyHints.length === 2);
  check('Kimi row carries an amount', initial.rows[1].value.startsWith('¥'));
  check('Aliyun row merges qwen and bailian and awaits AccessKey', initial.rows[2].value.includes('待配置') && groupedState.groups[2].keyCount === 2 && groupedState.groups[2].badges.some(b => b.text === '2 Key'));
  check('MiniMax row shows owed balance state', initial.rows[3].value.includes('-¥') && initial.rows[3].cls.includes('status-ok'));
  check('dieqiyun relay row shows its RMB balance', initial.rows[4].value.startsWith('¥') && initial.rows[4].cls.includes('theme-dieqiyun') && groupedState.groups[4].currency === 'CNY' && groupedState.groups[4].primary.startsWith('¥'));
  check('TJU row is quota-only', initial.rows[5].cls.includes('status-quota'));
  check('hero shows a single RMB total including the relay with sync state', /^¥/.test(initial.hero) && !initial.hero.includes('$') && initial.pill === '已同步', `${initial.hero} / ${initial.pill}`);
  check('hero counts 4 of 5 monetary sources until Aliyun is configured', initial.count === '4/5 平台', initial.count);
  check('hero platform labels include 蝶祈云', initial.platforms.includes('蝶祈云'), initial.platforms);
  check('summary is a single CNY total that includes the relay', groupedState.summary.currencies.length === 1 && groupedState.summary.currencies[0].currency === 'CNY' && groupedState.summary.includedLabels.includes('蝶祈云'), JSON.stringify(groupedState.summary));
  check('vault key count and grouped source count both reported', groupedState.vault.count === 8 && groupedState.vault.sourceCount === 6 && !groupedState.vault.error, JSON.stringify(groupedState.vault));

  // Tooltip should contain details but never a full API key.
  check('tooltip explains merged DeepSeek keys without a secret', initial.rows[0].title.includes('2 个 Key 已合并') && initial.rows[0].title.includes('充值余额') && !initial.rows[0].title.includes('sk-'));

  // ── Settings navigation ──────────────────────────────────────────────
  await evaluate(`document.getElementById('btnSettings').click(); true`);
  await sleep(600);
  const settings = await evaluate(`({
    mainHidden: document.getElementById('mainView').hidden,
    settingsHidden: document.getElementById('settingsView').hidden,
    vaultTitle: document.getElementById('apiFilePath').textContent,
    vaultSub: document.getElementById('apiFileSub').textContent,
    meta: document.getElementById('apiFileMeta').textContent,
    hint: document.getElementById('refreshHint').textContent,
    active: [...document.querySelectorAll('#refreshSegmented .is-active')].map(b => b.dataset.refresh),
    aot: document.getElementById('optAlwaysOnTop').checked,
    auto: document.getElementById('optAutoStart').checked,
    formHidden: document.getElementById('aliyunForm').hidden,
    configuredHidden: document.getElementById('aliyunConfigured').hidden,
    badge: document.getElementById('aliyunBadge').textContent,
    version: document.getElementById('appVersionLabel').textContent,
    innerHeight: window.innerHeight,
    cardHeight: document.getElementById('card').offsetHeight,
  })`);
  console.log('SETTINGS', JSON.stringify(settings));
  check('settings view opens and main hides', settings.mainHidden === true && settings.settingsHidden === false);
  check('encrypted vault summary is shown', settings.vaultTitle.includes('已加密保存') && settings.vaultTitle.includes('6 个来源') && settings.vaultSub.includes('Windows DPAPI'), JSON.stringify({ title: settings.vaultTitle, sub: settings.vaultSub }));
  check('key count and source count shown correctly', settings.meta === '8 个密钥 · 6 个来源', settings.meta);
  check('default interval is 5 minutes', settings.active.length === 1 && settings.active[0] === '300', JSON.stringify(settings.active));
  check('default always-on-top is on', settings.aot === true);
  check('auto-start default is off', settings.auto === false);
  check('Aliyun form shown when not configured', settings.formHidden === false && settings.configuredHidden === true);
  check('Aliyun badge reads 未配置', settings.badge === '未配置', settings.badge);
  check('settings shows the packaged app version', settings.version === 'v1.2.0', settings.version);
  check('settings window resized to measured height', Math.abs(settings.innerHeight - settings.cardHeight) <= 1, `${settings.innerHeight} vs ${settings.cardHeight}`);
  const focused = await evaluate(`document.activeElement && document.activeElement.id`);
  check('settings opens with keyboard-accessible focus', focused === 'btnBack', String(focused));

  // ── Input validation (no network) ────────────────────────────────────
  await evaluate(`document.getElementById('btnAliyunSave').click(); true`);
  await sleep(150);
  const emptyMsg = await evaluate(`({hidden: document.getElementById('aliyunMsg').hidden, text: document.getElementById('aliyunMsg').textContent})`);
  check('empty AccessKey shows inline validation error', emptyMsg.hidden === false && emptyMsg.text.includes('请填写完整'), JSON.stringify(emptyMsg));

  // ── Invalid AccessKey flows through the real Alibaba endpoint ────────
  await evaluate(`(() => {
    const id = document.getElementById('akId'); const secret = document.getElementById('akSecret');
    id.value = 'LTAI5tFakeAccessKeyForTest'; id.dispatchEvent(new Event('input', {bubbles:true}));
    secret.value = 'fakeSecretForSignatureTestOnly'; secret.dispatchEvent(new Event('input', {bubbles:true}));
    document.getElementById('aliyunForm').requestSubmit();
      return true;
  })()`);
  await waitFor(async () => {
    const r = await evaluate(`({busy:document.getElementById('btnAliyunSave').disabled, msg:document.getElementById('aliyunMsg').textContent, hidden:document.getElementById('aliyunMsg').hidden})`);
    return !r.busy && !r.hidden && r.msg.length > 0 ? r : null;
  }, 30000);
  const invalidMsg = await evaluate(`({text:document.getElementById('aliyunMsg').textContent, cls:document.getElementById('aliyunMsg').className})`);
  console.log('INVALID_AK_MSG', JSON.stringify(invalidMsg));
  check('invalid AccessKey reports friendly error', invalidMsg.text.includes('AccessKey ID 无效'), invalidMsg.text);
  const afterInvalid = await evaluate(`(async()=>{const s=await window.dock.getState();return {configured:s.aliyun.configured,badge:document.getElementById('aliyunBadge').textContent,secretValue:document.getElementById('akSecret').value}})()`);
  check('invalid credentials are not stored', afterInvalid.configured === false && afterInvalid.badge === '未配置');
  check('secret remains only in the input, not reflected elsewhere', afterInvalid.secretValue === 'fakeSecretForSignatureTestOnly');
  await evaluate(`document.getElementById('akSecret').value=''; document.getElementById('akId').value=''; true`);

  // ── Settings round-trips ─────────────────────────────────────────────
  await evaluate(`document.querySelector('#refreshSegmented [data-refresh="60"]').click(); true`);
  await waitFor(async () => (await evaluate(`document.querySelector('#refreshSegmented .is-active')?.dataset.refresh`)) === '60', 8000);
  let disk = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  check('refresh interval is persisted', disk.refreshSec === 60, String(disk.refreshSec));
  check('refresh interval hint updates', (await evaluate(`document.getElementById('refreshHint').textContent`)) === '每 1 分钟');
  await evaluate(`document.querySelector('#refreshSegmented [data-refresh="300"]').click(); true`);
  await waitFor(async () => (await evaluate(`document.querySelector('#refreshSegmented .is-active')?.dataset.refresh`)) === '300', 8000);

  await evaluate(`document.getElementById('optAlwaysOnTop').click(); true`);
  await waitFor(async () => {
    const s = await evaluate(`(async()=> (await window.dock.getState()).settings.alwaysOnTop)()`);
    return s === false;
  }, 8000);
  disk = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  check('always-on-top change is persisted', disk.alwaysOnTop === false);
  await evaluate(`document.getElementById('optAlwaysOnTop').click(); true`);
  await waitFor(async () => (await evaluate(`(async()=> (await window.dock.getState()).settings.alwaysOnTop)()`)) === true, 8000);

  await evaluate(`document.getElementById('optAutoStart').click(); true`);
  await waitFor(async () => (await evaluate(`(async()=> (await window.dock.getState()).settings.launchAtLogin)()`)) === true, 8000);
  disk = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  check('auto-start setting is persisted when enabled', disk.launchAtLogin === true);
  await evaluate(`document.getElementById('optAutoStart').click(); true`);
  await waitFor(async () => (await evaluate(`(async()=> (await window.dock.getState()).settings.launchAtLogin)()`)) === false, 8000);
  disk = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  check('auto-start setting is cleaned up when disabled', disk.launchAtLogin === false);

  // ── Back to main, refresh and return to settings ─────────────────────
  await evaluate(`document.getElementById('btnBack').click(); true`);
  await sleep(500);
  const back = await evaluate(`({mainHidden:document.getElementById('mainView').hidden,settingsHidden:document.getElementById('settingsView').hidden,rows:document.querySelectorAll('#accounts .account-row').length,innerHeight:window.innerHeight,cardHeight:document.getElementById('card').offsetHeight,active:document.activeElement?.id})`);
  check('back returns to main with rows intact', back.mainHidden === false && back.settingsHidden === true && back.rows === 6);
  check('main window height is restored', Math.abs(back.innerHeight - back.cardHeight) <= 1, `${back.innerHeight} vs ${back.cardHeight}`);

  const beforeRefresh = await evaluate(`document.getElementById('updateText').textContent`);
  await evaluate(`document.getElementById('btnRefresh').click(); true`);
  await sleep(300);
  await waitIdle();
  await sleep(300);
  const afterRefresh = await evaluate(`({text:document.getElementById('updateText').textContent,btn:document.getElementById('refreshLabel').textContent,disabled:document.getElementById('btnRefresh').disabled,hero:document.getElementById('heroAmount').textContent})`);
  check('manual refresh finishes and re-enables button', afterRefresh.disabled === false && afterRefresh.btn === '刷新' && afterRefresh.text.startsWith('更新于'), JSON.stringify(afterRefresh));
  console.log('REFRESH', beforeRefresh, '→', afterRefresh.text);

  // ── Tray hide + second-instance restore ──────────────────────────────
  await evaluate(`document.getElementById('btnMinimize').click(); true`);
  await sleep(600);
  const hiddenState = await evaluate(`document.visibilityState`);
  check('minimize hides the widget to tray', hiddenState === 'hidden', hiddenState);
  const second = spawn(electronExe, [...appArgs], { cwd, env, stdio: 'ignore' });
  await new Promise((resolve) => second.on('exit', resolve));
  await sleep(900);
  const shownAgain = await evaluate(`document.visibilityState`);
  check('second launch restores the existing widget (single instance)', shownAgain === 'visible', shownAgain);

  console.log(`\nQA_RESULT passed=${passed} failed=${failed}`);
  await evaluate(`window.dock.close(); true`).catch(() => {});
  await sleep(800);
} catch (err) {
  failed++;
  console.error('QA_ERROR', err && err.stack ? err.stack : err);
} finally {
  try {
    ws?.close();
  } catch {}
  if (child.exitCode === null) {
    try {
      child.kill();
    } catch {}
  }
  await sleep(400);
  if (logs.trim()) console.log('--- electron logs ---\n' + logs.slice(-4000));
  process.exit(failed ? 1 : 0);
}
