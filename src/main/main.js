'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  screen,
  shell,
  safeStorage,
  nativeTheme,
} = require('electron');

const {
  publicAccount,
  readAccountsFile,
  accountFromVaultEntry,
  accountForAliyunAccessKey,
  accountFromCustomEntry,
  defaultLabelForProvider,
  maskKey,
} = require('./accounts');
const {
  fetchDeepSeek,
  fetchKimi,
  fetchMiniMax,
  fetchDieQiYun,
  fetchCustomBalance,
  normalizeAliyun,
} = require('./providers');
const { queryAccountBalance } = require('./aliyun');
const { publicError } = require('./errors');
const { buildGroupedAccounts, computeSummary } = require('./groups');
const { SettingsStore, ALLOWED_REFRESH } = require('./store');
const { CredentialVault } = require('./vault');

// ---------------------------------------------------------------------------
// Constants / tiny utilities
// ---------------------------------------------------------------------------
// The transparent glass fills the whole window (no shadow padding), so the
// window itself is exactly the visible card width.
const WINDOW_WIDTH = 380;
const CAPTURE_PATH = process.env.BALANCE_DOCK_CAPTURE || '';
const CAPTURE_VIEW = process.env.BALANCE_DOCK_CAPTURE_VIEW || 'main';
const ASSETS = path.join(__dirname, '..', '..', 'assets');
const ICON_ICO = path.join(ASSETS, 'icon.ico');

const ALLOWED_DOCS = {
  'aliyun-ak-help': 'https://help.aliyun.com/zh/ram/user-guide/create-an-accesskey-pair',
  'aliyun-ram': 'https://ram.console.aliyun.com/users',
};

const ONBOARDING_PROVIDERS = [
  {
    id: 'custom-new',
    name: '自定义余额接口',
    description: '任意 HTTPS JSON 接口 · 自己填写余额字段',
    mode: 'custom',
    glyph: '＋',
    brand: 'custom',
    placeholder: '',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    description: '官方 API · 余额、充值余额与赠金',
    mode: 'apiKey',
    glyph: 'DS',
    brand: 'deepseek',
    placeholder: 'sk-…',
  },
  {
    id: 'kimi',
    name: 'Kimi',
    description: 'Moonshot / Kimi 开放平台余额',
    mode: 'apiKey',
    glyph: 'K',
    brand: 'kimi',
    placeholder: 'sk-…',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    description: '按量付费账户钱包余额',
    mode: 'apiKey',
    glyph: 'M',
    brand: 'minimax',
    placeholder: 'sk-api-…',
  },
  {
    id: 'aliyun',
    name: '阿里云 · 通义千问 / 百炼',
    description: '账户级余额 · 需要只读 AccessKey',
    mode: 'aliyun',
    glyph: '云',
    brand: 'aliyun',
    placeholder: '',
  },
  {
    id: 'dieqiyun',
    name: '蝶祈云中转站',
    description: '中转站账户钱包余额（人民币）',
    mode: 'apiKey',
    glyph: '蝶',
    brand: 'dieqiyun',
    placeholder: 'sk-…',
  },
];

const PROVIDER_FETCHERS = {
  deepseek: fetchDeepSeek,
  kimi: fetchKimi,
  minimax: fetchMiniMax,
  dieqiyun: fetchDieQiYun,
};

const KNOWN_VAULT_PROVIDERS = new Set(['deepseek', 'kimi', 'minimax', 'aliyun', 'dieqiyun', 'tju']);

const CONSOLE_URLS = {
  deepseek: 'https://platform.deepseek.com/api_keys',
  kimi: 'https://platform.kimi.com/console/api-keys',
  minimax: 'https://platform.minimax.cn/user-center/basic-information/interface-key',
  dieqiyun: 'https://www.dieqiyun.top/keys',
  aliyun: 'https://ram.console.aliyun.com/users',
  'aliyun-help': 'https://help.aliyun.com/zh/ram/user-guide/create-an-accesskey-pair',
};

app.setName('BalanceDock');
if (process.env.BALANCE_DOCK_USER_DATA_DIR) {
  // Isolated profile for automated QA runs.
  app.setPath('userData', path.resolve(process.env.BALANCE_DOCK_USER_DATA_DIR));
} else if (CAPTURE_PATH) {
  // Keep visual QA runs away from the real settings / encrypted credentials.
  app.setPath('userData', path.join(os.tmpdir(), 'balance-dock-capture-profile'));
}

let win = null;
let onboardingWin = null;
let tray = null;
let store = null;
let vault = null;
let onboardingFirstRun = false;
let vaultError = null;
let accounts = []; // full records (with secrets) — main process only
let results = {}; // id -> sanitized result for the renderer
let refreshing = false;
let refreshQueued = false;
let refreshTimer = null;
let nextRefreshAt = null;
let lastRefreshFinishedAt = null;
let aliyunEpoch = 0;
let aliyunInfo = { configured: false, credentials: null, error: null };
let windowReady = false;
let pendingNavigate = null;
let captureHandled = false;
let moveSaveTimer = null;
let isQuitting = false;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// View-model helpers
// ---------------------------------------------------------------------------
function quotaResult() {
  return {
    status: 'quota',
    primary: '校内免费',
    tone: 'info',
    sub: '校内额度 · 按月统计',
    badges: [],
    details: [
      { label: '服务', value: '天津大学智能体广场 · 词元（Token）API' },
      { label: '额度', value: '校内免费额度，按月统计' },
      { label: '余额查询', value: '官方未提供余额 API，请在智能体广场查看用量' },
    ],
    warning: null,
    updatedAt: null,
  };
}

function unsupportedResult() {
  return {
    status: 'unsupported',
    primary: '暂不支持',
    tone: 'muted',
    sub: '该服务暂无自动余额查询',
    badges: [],
    details: [{ label: '说明', value: '余额坞目前无法识别这个名称对应的余额接口。' }],
    warning: null,
    updatedAt: null,
  };
}

function unconfiguredResult() {
  return {
    status: 'unconfigured',
    primary: '待配置',
    tone: 'muted',
    sub: '需配置阿里云 AccessKey',
    badges: [],
    details: [
      { label: '说明', value: '通义千问 / 阿里云百炼的 API Key 无法直接查询余额。' },
      { label: '下一步', value: '打开设置，填写阿里云 AccessKey 后即可同步账户余额。' },
    ],
    warning: null,
    updatedAt: null,
  };
}

function makeOkResult(normalized) {
  return {
    status: 'ok',
    amount: normalized.amount,
    currency: normalized.currency,
    primary: normalized.primary,
    tone: normalized.tone || 'normal',
    sub: normalized.sub,
    badges: normalized.badges || [],
    details: normalized.details || [],
    warning: normalized.warning || null,
    updatedAt: nowIso(),
  };
}

async function loadAliyunInfo() {
  aliyunInfo = await store.getAliyunCredentials();
  return aliyunInfo;
}

function aliyunStatus() {
  if (!store) return { configured: false, maskedId: null, error: null };
  const info = aliyunInfo;
  let maskedId = null;
  if (info.configured) {
    const id = info.credentials.accessKeyId;
    maskedId = id.length > 8 ? `${id.slice(0, 4)}••••••••${id.slice(-4)}` : `••••${id.slice(-4)}`;
  }
  return { configured: info.configured, maskedId, error: info.error || null };
}

function getRawAccountViews() {
  return accounts.map((record) => {
    const base = publicAccount(record);
    const r = results[record.id] || { status: 'loading' };
    return { ...base, ...r };
  });
}

function getPublicState() {
  const groupedViews = buildGroupedAccounts(getRawAccountViews());
  const finished = groupedViews.filter((a) => a.status === 'ok' || a.status === 'stale').length;
  return {
    accounts: groupedViews,
    summary: computeSummary(groupedViews),
    refreshing,
    lastRefreshFinishedAt,
    nextRefreshAt,
    vault: {
      count: vault ? vault.getEntries().length : 0,
      sourceCount: groupedViews.length,
      error: vaultError || (vault ? vault.error : null),
    },
    settings: store ? store.publicSettings() : null,
    aliyun: aliyunStatus(),
    appVersion: app.getVersion(),
    finishedAccounts: finished,
    now: Date.now(),
  };
}

function broadcastState(stateOverride) {
  const state = stateOverride || getPublicState();
  if (win && !win.isDestroyed()) {
    try {
      win.webContents.send('state', state);
    } catch {
      /* window is going away */
    }
  }
  updateTray(state);
  sendOnboardingState();
  return state;
}

// ---------------------------------------------------------------------------
// Credential vault → account records / cache
// ---------------------------------------------------------------------------
function rebuildAccountsFromVault() {
  const previous = new Map(accounts.map((a) => [a.id, a.key]));
  const next = [];
  if (vault && !vault.error) {
    const customById = new Map(vault.getCustomSources().map((s) => [s.id, s]));
    for (const entry of vault.getEntries()) {
      let record = null;
      if (typeof entry.provider === 'string' && entry.provider.startsWith('custom:')) {
        const source = customById.get(entry.provider.slice(7));
        if (source) record = accountFromCustomEntry(entry, source);
      } else {
        record = accountFromVaultEntry(entry);
      }
      if (record) next.push(record);
    }
  }
  if (aliyunInfo.configured && !next.some((a) => a.provider === 'aliyun')) {
    next.push(accountForAliyunAccessKey());
  }
  accounts = next;
  const valid = new Set(accounts.map((a) => a.id));
  for (const id of Object.keys(results)) {
    if (!valid.has(id)) delete results[id];
  }
  for (const acct of accounts) {
    if (previous.has(acct.id) && previous.get(acct.id) !== acct.key) {
      delete results[acct.id];
    }
  }
  return { changed: true, count: accounts.length, error: null };
}

function pendingLegacyRecords(records) {
  if (!vault || vault.error || !Array.isArray(records)) {
    return { pending: [], skipped: Array.isArray(records) ? records.length : 0, unsupported: 0 };
  }
  const existing = vault.getEntries();
  const seen = new Set(existing.map((e) => `${e.provider}\u0000${e.secret}`));
  const pending = [];
  let skipped = 0;
  let unsupported = 0;
  for (const rec of records) {
    if (!rec || !rec.provider || !KNOWN_VAULT_PROVIDERS.has(rec.provider)) {
      skipped += 1;
      unsupported += 1;
      continue;
    }
    const fingerprint = `${rec.provider}\u0000${rec.key}`;
    if (seen.has(fingerprint)) {
      skipped += 1;
      continue;
    }
    seen.add(fingerprint);
    pending.push(rec);
  }
  return { pending, skipped, unsupported };
}

function legacyFileInfo() {
  const file = readAccountsFile(store.data.apiPath);
  const { pending, skipped, unsupported } = pendingLegacyRecords(file.records);
  return {
    path: store.data.apiPath,
    exists: file.exists,
    count: file.records.length,
    importableCount: pending.length,
    skipped,
    unsupported,
    error: file.error,
  };
}

async function importLegacyRecords(records) {
  const { pending, skipped, unsupported } = pendingLegacyRecords(records);
  if (pending.length === 0) {
    return { ok: true, imported: 0, skipped, unsupported, total: records.length };
  }
  const now = new Date().toISOString();
  const entries = pending.map((rec) => ({
    id: rec.id,
    provider: rec.provider,
    label: rec.name,
    secret: rec.key,
    keyHint: rec.keyHint,
    createdAt: now,
  }));
  try {
    await vault.addEntries(entries);
  } catch {
    return { ok: false, message: '无法写入本机加密保险库', imported: 0, skipped, unsupported, total: records.length };
  }
  return { ok: true, imported: pending.length, skipped, unsupported, total: records.length };
}

function applyStaticResults() {
  for (const acct of accounts) {
    if (acct.provider === 'tju') {
      results[acct.id] = quotaResult();
    } else if (acct.provider === 'unknown') {
      results[acct.id] = unsupportedResult();
    } else if (acct.provider === 'aliyun' && !aliyunInfo.configured) {
      results[acct.id] = unconfiguredResult();
    }
  }
}

function loadCacheFromDisk() {
  const cache = store.loadCache();
  if (!cache || cache.apiPath !== store.data.apiPath) return;
  for (const acct of accounts) {
    const r = cache.results[acct.id];
    if (!r || typeof r !== 'object') continue;
    if (acct.provider === 'aliyun' && !aliyunInfo.configured) continue;
    if (r.status === 'ok') {
      const validDetails = Array.isArray(r.details)
        ? r.details.filter((d) => d && typeof d.label === 'string' && typeof d.value === 'string')
        : [];
      const validBadges = Array.isArray(r.badges)
        ? r.badges.filter((b) => b && typeof b.text === 'string' && typeof b.tone === 'string')
        : [];
      if (
        Number.isFinite(r.amount) &&
        typeof r.primary === 'string' &&
        typeof r.sub === 'string' &&
        typeof r.updatedAt === 'string'
      ) {
        results[acct.id] = {
          status: 'ok',
          amount: r.amount,
          currency: typeof r.currency === 'string' ? r.currency : 'CNY',
          primary: r.primary,
          tone: r.tone === 'negative' ? 'negative' : 'normal',
          sub: r.sub,
          badges: validBadges,
          details: validDetails,
          warning: typeof r.warning === 'string' ? r.warning : null,
          updatedAt: r.updatedAt,
        };
      }
    }
  }
}

function saveCacheNow() {
  if (!store) return;
  const safe = {};
  for (const acct of accounts) {
    const r = results[acct.id];
    if (!r) continue;
    if (r.status === 'ok') safe[acct.id] = r;
    else if (r.status === 'stale') {
      // Keep showing the last known amount on next launch even if the last
      // refresh failed; the fresh attempt will replace it shortly.
      safe[acct.id] = { ...r, status: 'ok', error: undefined, failedAt: undefined };
    } else if (r.status === 'quota' || r.status === 'unsupported') safe[acct.id] = r;
  }
  store.saveCache({
    version: 1,
    apiPath: store.data.apiPath,
    savedAt: Date.now(),
    results: safe,
  });
}

// ---------------------------------------------------------------------------
// Refresh orchestration
// ---------------------------------------------------------------------------
function clearRefreshTimer() {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

function scheduleNextRefresh() {
  clearRefreshTimer();
  const sec = store ? store.data.refreshSec : 300;
  nextRefreshAt = Date.now() + sec * 1000;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refreshAll('auto').catch(() => {});
  }, sec * 1000);
}

async function refreshAll(reason = 'manual') {
  if (refreshing) {
    if (['file-change', 'api-file-changed', 'aliyun-saved', 'vault-changed', 'queued'].includes(reason)) {
      refreshQueued = true;
    }
    return { started: false, busy: true };
  }
  refreshing = true;
  refreshQueued = false;
  nextRefreshAt = null;
  clearRefreshTimer();

  try {
    rebuildAccountsFromVault();
    applyStaticResults();

    const credsInfo = aliyunInfo;
    const aliyunCreds = credsInfo.configured ? credsInfo.credentials : null;
    const customById = new Map(vault ? vault.getCustomSources().map((s) => [s.id, s]) : []);
    const tasks = [];
    let aliyunIds = [];

    for (const acct of accounts) {
      if (acct.provider === 'tju' || acct.provider === 'unknown') continue;

      if (acct.provider === 'aliyun') {
        if (!aliyunCreds) {
          results[acct.id] = unconfiguredResult();
        } else {
          aliyunIds.push(acct.id);
          if (!results[acct.id] || ['error', 'unconfigured'].includes(results[acct.id].status)) {
            results[acct.id] = { status: 'loading' };
          }
        }
        continue;
      }

      if (!results[acct.id] || results[acct.id].status === 'error') {
        results[acct.id] = { status: 'loading' };
      }

      let promise;
      if (acct.provider === 'deepseek') promise = fetchDeepSeek(acct.key);
      else if (acct.provider === 'kimi') promise = fetchKimi(acct.key);
      else if (acct.provider === 'minimax') promise = fetchMiniMax(acct.key);
      else if (acct.provider === 'dieqiyun') promise = fetchDieQiYun(acct.key);
      else if (acct.provider.startsWith('custom:')) {
        const source = customById.get(acct.provider.slice(7));
        if (!source) {
          results[acct.id] = unsupportedResult();
          continue;
        }
        promise = fetchCustomBalance(acct.key, source);
      }
      else {
        results[acct.id] = unsupportedResult();
        continue;
      }
      tasks.push({ ids: [acct.id], promise });
    }

    if (aliyunIds.length > 0 && aliyunCreds) {
      const epoch = aliyunEpoch;
      tasks.push({
        ids: aliyunIds,
        isAliyun: true,
        epoch,
        promise: queryAccountBalance(aliyunCreds).then(normalizeAliyun),
      });
    }

    broadcastState();

    await Promise.all(
      tasks.map(async (task) => {
        try {
          const normalized = await task.promise;
          if (task.isAliyun && task.epoch !== aliyunEpoch) return;
          for (const id of task.ids) results[id] = makeOkResult(normalized);
        } catch (err) {
          if (task.isAliyun && task.epoch !== aliyunEpoch) return;
          const error = publicError(err);
          for (const id of task.ids) {
            const prev = results[id];
            if (prev && Number.isFinite(prev.amount) && (prev.status === 'ok' || prev.status === 'stale')) {
              results[id] = { ...prev, status: 'stale', error, failedAt: Date.now() };
            } else {
              results[id] = { status: 'error', error };
            }
          }
        }
        broadcastState();
      })
    );
  } catch (err) {
    console.error('[balance-dock] refresh setup failed:', publicError(err).message);
  } finally {
    refreshing = false;
    lastRefreshFinishedAt = Date.now();
    saveCacheNow();
    scheduleNextRefresh();
    broadcastState();
    maybeCapture();
    if (refreshQueued) {
      refreshQueued = false;
      setTimeout(() => refreshAll('queued').catch(() => {}), 250);
    }
  }
  return { started: true };
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function clampPositionToDisplay(x, y, width, height) {
  let bestArea = 0;
  let bestWorkArea = null;
  for (const d of screen.getAllDisplays()) {
    const a = d.workArea;
    const iw = Math.max(0, Math.min(x + width, a.x + a.width) - Math.max(x, a.x));
    const ih = Math.max(0, Math.min(y + height, a.y + a.height) - Math.max(y, a.y));
    if (iw * ih > bestArea) {
      bestArea = iw * ih;
      bestWorkArea = a;
    }
  }
  if (!bestWorkArea) return null;
  const a = bestWorkArea;
  return {
    x: Math.min(Math.max(x, a.x), Math.max(a.x, a.x + a.width - width)),
    y: Math.min(Math.max(y, a.y), Math.max(a.y, a.y + a.height - height)),
  };
}

function getSavedOrInitialPosition(width, height) {
  const saved = store.data.windowPos;
  if (saved) {
    // Keep a saved position (also one left over from a different monitor
    // layout) fully on-screen instead of letting the widget hang off an edge.
    const clamped = clampPositionToDisplay(saved.x, saved.y, width, height);
    if (clamped) return clamped;
  }
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(wa.x + wa.width - width - 24),
    y: Math.round(wa.y + 24),
  };
}

function saveWindowPosition() {
  if (!win || win.isDestroyed() || !store) return;
  try {
    const b = win.getBounds();
    store.update({ windowPos: { x: b.x, y: b.y } });
  } catch {
    /* best effort */
  }
}

function handleRendererResize(event, requestedHeight) {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
  const raw = Number(requestedHeight);
  if (!Number.isFinite(raw)) return;
  const b = win.getBounds();
  const display = screen.getDisplayMatching(b);
  const wa = display.workArea;
  const maxH = Math.max(220, wa.height - 6);
  const height = Math.min(Math.max(160, Math.round(raw)), maxH);
  const width = WINDOW_WIDTH;
  const x = Math.min(Math.max(b.x, wa.x), Math.max(wa.x, wa.x + wa.width - width));
  const y = Math.min(Math.max(b.y, wa.y), Math.max(wa.y, wa.y + wa.height - height));
  if (height === b.height && y === b.y && x === b.x) return;
  win.setBounds({ x, y, width, height }, false);
}

function showWidget() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  updateTray(getPublicState());
}

function hideWidget() {
  if (!win || win.isDestroyed()) return;
  if (moveSaveTimer) {
    clearTimeout(moveSaveTimer);
    moveSaveTimer = null;
    saveWindowPosition();
  }
  win.hide();
  updateTray(getPublicState());
}

function createWindow() {
  const initialHeight = 680;
  const pos = getSavedOrInitialPosition(WINDOW_WIDTH, initialHeight);

  win = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: initialHeight,
    x: pos.x,
    y: pos.y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: !!store.data.alwaysOnTop,
    hasShadow: false,
    icon: ICON_ICO,
    title: '余额坞',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    if (CAPTURE_PATH) {
      win.showInactive();
    } else if (onboardingFirstRun) {
      // Brand-new profile: show the setup window first; the widget appears
      // as soon as the user finishes or closes setup.
      openOnboardingWindow();
    } else {
      showWidget();
    }
  });

  win.on('moved', () => {
    if (moveSaveTimer) clearTimeout(moveSaveTimer);
    moveSaveTimer = setTimeout(() => {
      moveSaveTimer = null;
      saveWindowPosition();
    }, 350);
  });

  win.on('show', () => updateTray(getPublicState()));
  win.on('hide', () => updateTray(getPublicState()));
  win.on('closed', () => {
    win = null;
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });

  if (process.env.BALANCE_DOCK_DEVTOOLS === '1') {
    win.webContents.once('did-finish-load', () => {
      win.webContents.openDevTools({ mode: 'detach' });
    });
  }
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------
function updateTray(stateArg) {
  if (!tray || tray.isDestroyed()) return;
  let state = stateArg;
  if (!state) {
    try {
      state = getPublicState();
    } catch {
      state = null;
    }
  }
  if (!state) return;

  const currencies = state.summary && Array.isArray(state.summary.currencies) ? state.summary.currencies : [];
  const total = currencies.length ? currencies.map((c) => c.totalText).join(' · ') : null;
  const tip = total
    ? `余额坞 · 平台可用余额 ${total}\n已同步 ${state.finishedAccounts}/${state.accounts.length} 个来源`
    : '余额坞 · API 账户余额';
  try {
    tray.setToolTip(tip);
  } catch {
    /* ignore tooltip length limits */
  }

  const visible = !!(win && !win.isDestroyed() && win.isVisible());
  const template = [
    { label: total ? `平台可用余额 ${total}` : '等待同步…', enabled: false },
    { type: 'separator' },
    { label: visible ? '隐藏余额坞' : '显示余额坞', click: () => (visible ? hideWidget() : showWidget()) },
    {
      label: state.refreshing ? '正在刷新…' : '立即刷新',
      enabled: !state.refreshing,
      click: () => {
        refreshAll('tray').catch(() => {});
      },
    },
    { label: '设置…', click: () => openSettingsFromTray() },
    { type: 'separator' },
    {
      label: '退出余额坞',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  try {
    // The multi-resolution .ico lets Windows pick the crispest size for the
    // current DPI and taskbar scale.
    tray = new Tray(ICON_ICO);
    tray.setToolTip('余额坞 · API 账户余额');
    tray.on('click', () => {
      if (win && win.isVisible()) hideWidget();
      else showWidget();
    });
    updateTray(getPublicState());
  } catch (err) {
    console.error('[balance-dock] tray init failed:', err.message);
  }
}

function openSettingsFromTray() {
  if (!win || win.isDestroyed()) return;
  showWidget();
  if (windowReady) win.webContents.send('ui:navigate', 'settings');
  else pendingNavigate = 'settings';
}

// ---------------------------------------------------------------------------
// Onboarding / source manager window
// ---------------------------------------------------------------------------
function onboardingSnapshot() {
  const state = getPublicState();
  return {
    ...state,
    providers: ONBOARDING_PROVIDERS,
    legacy: legacyFileInfo(),
    mode: onboardingFirstRun ? 'first-run' : 'manage',
  };
}

function sendOnboardingState() {
  if (!onboardingWin || onboardingWin.isDestroyed()) return;
  try {
    onboardingWin.webContents.send('onboarding:state', onboardingSnapshot());
  } catch {
    /* window is going away */
  }
}

function openOnboardingWindow() {
  if (onboardingWin && !onboardingWin.isDestroyed()) {
    onboardingWin.show();
    onboardingWin.focus();
    return onboardingWin;
  }
  onboardingWin = new BrowserWindow({
    width: 900,
    height: 840,
    minWidth: 780,
    minHeight: 640,
    show: false,
    title: '余额坞 · 余额来源',
    backgroundColor: '#08161c',
    autoHideMenuBar: true,
    icon: ICON_ICO,
    webPreferences: {
      preload: path.join(__dirname, '..', 'onboarding-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  onboardingWin.loadFile(path.join(__dirname, '..', 'renderer', 'onboarding.html'));
  onboardingWin.once('ready-to-show', () => {
    if (!onboardingWin || onboardingWin.isDestroyed()) return;
    onboardingWin.show();
    onboardingWin.focus();
  });
  onboardingWin.on('closed', () => {
    onboardingWin = null;
    onboardingFirstRun = false;
    if (win && !win.isDestroyed() && !win.isVisible()) showWidget();
  });
  onboardingWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  onboardingWin.webContents.on('will-navigate', (event, url) => {
    if (onboardingWin && url !== onboardingWin.webContents.getURL()) event.preventDefault();
  });
  return onboardingWin;
}

// ---------------------------------------------------------------------------
// Auto launch / capture
// ---------------------------------------------------------------------------

function applyAutoLaunch(enabled) {
  const options = {
    openAtLogin: !!enabled,
    path: process.execPath,
    args: app.isPackaged ? [] : [path.resolve(app.getAppPath())],
  };
  app.setLoginItemSettings(options);
}

// ---------------------------------------------------------------------------
// Capture mode (dev QA only — enabled by BALANCE_DOCK_CAPTURE env var)
// ---------------------------------------------------------------------------
async function maybeCapture() {
  if (!CAPTURE_PATH || captureHandled) return;
  if (!windowReady || refreshing || !lastRefreshFinishedAt) return;
  if (!win || win.isDestroyed()) return;
  captureHandled = true;
  try {
    await delay(CAPTURE_VIEW === 'main' ? 900 : 650);
    if (CAPTURE_VIEW === 'settings') {
      await win.webContents.executeJavaScript("document.getElementById('btnSettings').click(); true");
      await delay(650);
    } else if (CAPTURE_VIEW === 'settings-aliyun') {
      await win.webContents.executeJavaScript("document.getElementById('btnSettings').click(); true");
      await delay(350);
      await win.webContents.executeJavaScript(
        "const el=document.getElementById('akId'); if(el) el.focus(); true"
      );
      await delay(350);
    }
    const image = await win.webContents.capturePage();
    fs.writeFileSync(CAPTURE_PATH, image.toPNG());
    const size = image.getSize();
    console.log(`CAPTURE_OK ${CAPTURE_PATH} ${size.width}x${size.height}`);
  } catch (err) {
    console.error('CAPTURE_FAIL', err && err.message);
  } finally {
    setTimeout(() => app.exit(0), 100);
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function registerIpc() {
  ipcMain.handle('state:get', () => getPublicState());

  ipcMain.handle('onboarding:open', () => {
    openOnboardingWindow();
    return true;
  });

  ipcMain.handle('refresh', async () => {
    await refreshAll('manual');
    return { ok: true, state: getPublicState() };
  });

  ipcMain.handle('settings:update', (_event, patch) => {
    if (!patch || typeof patch !== 'object') return { ok: false, message: '无效的设置' };
    const next = {};
    if ('refreshSec' in patch) {
      const v = Number(patch.refreshSec);
      if (!ALLOWED_REFRESH.includes(v)) return { ok: false, message: '不支持的刷新间隔' };
      next.refreshSec = v;
    }
    if ('alwaysOnTop' in patch) {
      if (typeof patch.alwaysOnTop !== 'boolean') return { ok: false, message: '无效的设置' };
      next.alwaysOnTop = patch.alwaysOnTop;
    }
    if ('launchAtLogin' in patch) {
      if (typeof patch.launchAtLogin !== 'boolean') return { ok: false, message: '无效的设置' };
      next.launchAtLogin = patch.launchAtLogin;
    }
    if (Object.keys(next).length === 0) return { ok: true, state: getPublicState() };

    try {
      if ('alwaysOnTop' in next && win && !win.isDestroyed()) {
        win.setAlwaysOnTop(next.alwaysOnTop);
      }
      if ('launchAtLogin' in next) applyAutoLaunch(next.launchAtLogin);
      store.update(next);
    } catch (err) {
      return { ok: false, message: '设置保存失败，请稍后重试' };
    }
    if ('refreshSec' in next) scheduleNextRefresh();
    const state = broadcastState();
    return { ok: true, state };
  });

  ipcMain.handle('settings:chooseApiFile', async () => {
    openOnboardingWindow();
    return { ok: true };
  });

  ipcMain.handle('settings:saveAliyun', async (_event, payload) => {
    const accessKeyId = String((payload && payload.accessKeyId) || '').trim();
    const accessKeySecret = String((payload && payload.accessKeySecret) || '').trim();
    if (!accessKeyId || !accessKeySecret) {
      return { ok: false, message: '请填写完整的 AccessKey ID 和 AccessKey Secret' };
    }
    if (accessKeyId.length > 128 || accessKeySecret.length > 256 || /\s/.test(accessKeyId) || /\s/.test(accessKeySecret)) {
      return { ok: false, message: '凭据中不能包含空格，且长度需符合 AccessKey 格式' };
    }
    try {
      await queryAccountBalance({ accessKeyId, accessKeySecret });
    } catch (err) {
      const pe = publicError(err);
      return { ok: false, message: [pe.message, pe.hint].filter(Boolean).join(' '), code: pe.code };
    }
    try {
      await store.setAliyunCredentials({ accessKeyId, accessKeySecret });
      await loadAliyunInfo();
    } catch {
      return { ok: false, message: '凭据无法保存：系统加密存储当前不可用' };
    }
    aliyunEpoch += 1;
    rebuildAccountsFromVault();
    applyStaticResults();
    broadcastState();
    refreshAll('aliyun-saved').catch(() => {});
    return { ok: true, state: getPublicState() };
  });

  ipcMain.handle('settings:clearAliyun', async () => {
    try {
      store.clearAliyunCredentials();
      await loadAliyunInfo();
    } catch {
      return { ok: false, message: '清除凭据失败，请稍后重试' };
    }
    aliyunEpoch += 1;
    rebuildAccountsFromVault();
    applyStaticResults();
    saveCacheNow();
    broadcastState();
    return { ok: true, state: getPublicState() };
  });

  // -------------------------------------------------------------------------
  // Onboarding / source manager
  // -------------------------------------------------------------------------
  ipcMain.handle('onboarding:getState', () => onboardingSnapshot());

  ipcMain.handle('onboarding:addKey', async (_event, payload) => {
    const provider = String((payload && payload.provider) || '');
    const secret = String((payload && payload.secret) || '').trim();
    const fetcher = PROVIDER_FETCHERS[provider];
    if (!fetcher) return { ok: false, message: '该来源不支持直接添加 API Key' };
    if (!/^(?:sk|tk)-[A-Za-z0-9._-]{8,}$/.test(secret)) {
      return { ok: false, message: 'Key 格式不正确，应以 sk- 开头（请检查是否复制了多余空格或换行）' };
    }
    if (!vault || vault.error) {
      return { ok: false, message: vault && vault.error ? vault.error : '加密保险库当前不可用' };
    }
    if (vault.findBySecret(provider, secret)) {
      return { ok: false, message: '这个 Key 已经添加过了' };
    }
    let normalized;
    try {
      normalized = await fetcher(secret);
    } catch (err) {
      const pe = publicError(err);
      return { ok: false, message: [pe.message, pe.hint].filter(Boolean).join(' ') || '验证失败' };
    }
    let added;
    try {
      added = await vault.addEntries([
        {
          provider,
          label: defaultLabelForProvider(provider),
          secret,
          keyHint: maskKey(secret),
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch {
      return { ok: false, message: '无法保存到本机加密保险库' };
    }
    rebuildAccountsFromVault();
    const newId = added && added[0] ? added[0].id : null;
    if (newId) results[newId] = makeOkResult(normalized);
    applyStaticResults();
    broadcastState();
    refreshAll('vault-changed').catch(() => {});
    return { ok: true, state: onboardingSnapshot(), primary: normalized.primary };
  });

  ipcMain.handle('onboarding:addAliyun', async (_event, payload) => {
    const accessKeyId = String((payload && payload.accessKeyId) || '').trim();
    const accessKeySecret = String((payload && payload.accessKeySecret) || '').trim();
    if (!accessKeyId || !accessKeySecret) {
      return { ok: false, message: '请填写完整的 AccessKey ID 和 AccessKey Secret' };
    }
    if (
      accessKeyId.length > 128 ||
      accessKeySecret.length > 256 ||
      /\s/.test(accessKeyId) ||
      /\s/.test(accessKeySecret)
    ) {
      return { ok: false, message: '凭据中不能包含空格，且长度需符合 AccessKey 格式' };
    }
    try {
      await queryAccountBalance({ accessKeyId, accessKeySecret });
    } catch (err) {
      const pe = publicError(err);
      return { ok: false, message: [pe.message, pe.hint].filter(Boolean).join(' ') || '验证失败' };
    }
    try {
      await store.setAliyunCredentials({ accessKeyId, accessKeySecret });
      await loadAliyunInfo();
    } catch {
      return { ok: false, message: '凭据无法保存：系统加密存储当前不可用' };
    }
    aliyunEpoch += 1;
    rebuildAccountsFromVault();
    applyStaticResults();
    broadcastState();
    refreshAll('vault-changed').catch(() => {});
    return { ok: true, state: onboardingSnapshot() };
  });

  ipcMain.handle('onboarding:addCustom', async (_event, payload) => {
    if (!vault || vault.error) {
      return { ok: false, message: vault && vault.error ? vault.error : '加密保险库当前不可用' };
    }
    const name = String((payload && payload.name) || '').trim();
    if (!name) return { ok: false, message: '请填写来源名称' };
    if (Array.from(name).length > 40) return { ok: false, message: '来源名称最多 40 个字符' };
    if (/[\r\n\0]/.test(name)) return { ok: false, message: '来源名称不能包含换行' };
    if (vault.getCustomSources().some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, message: '已有同名的自定义来源，请换一个名称' };
    }

    const urlText = String((payload && payload.url) || '').trim();
    let parsed;
    try {
      parsed = new URL(urlText);
    } catch {
      return { ok: false, message: '余额查询地址不是有效的 URL（需要以 https:// 开头）' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, message: '余额查询地址必须使用 HTTPS，避免 API Key 以明文经过网络' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, message: '请不要把账号密码写在 URL 中，API Key 应填在单独字段里' };
    }

    const secret = String((payload && payload.secret) || '').trim();
    if (!secret) return { ok: false, message: '请填写 API Key' };
    if (secret.length > 4096 || /[\r\n\0]/.test(secret)) {
      return { ok: false, message: 'API Key 格式不正确（不能包含换行，长度不能超过 4096）' };
    }

    const header = String((payload && payload.header) ?? 'Authorization').trim() || 'Authorization';
    if (!/^[A-Za-z0-9-]{1,64}$/.test(header)) {
      return { ok: false, message: '认证 Header 名称只能包含字母、数字和连字符' };
    }
    if (['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'cookie'].includes(header.toLowerCase())) {
      return { ok: false, message: '该 Header 名称不能用于 API Key 认证' };
    }
    const prefix = payload && payload.prefix !== undefined && payload.prefix !== null
      ? String(payload.prefix)
      : header.toLowerCase() === 'authorization' ? 'Bearer ' : '';
    if (prefix.length > 80 || /[\r\n\0]/.test(prefix)) {
      return { ok: false, message: '认证值前缀格式不正确' };
    }

    const pathText = String((payload && payload.path) || '').trim();
    if (pathText.length > 200 || /[\r\n\0]/.test(pathText)) {
      return { ok: false, message: 'JSON 字段路径格式不正确' };
    }
    const currency = String((payload && payload.currency) || 'CNY').trim().toUpperCase();
    if (!/^[A-Z]{3,5}$/.test(currency)) {
      return { ok: false, message: '币种请填 3–5 位字母代码，例如 CNY、USD' };
    }
    const rawScale = payload && payload.scale !== undefined && payload.scale !== '' ? Number(payload.scale) : 1;
    if (!Number.isFinite(rawScale) || rawScale <= 0 || rawScale > 1e9) {
      return { ok: false, message: '金额倍率必须是大于 0 的数字' };
    }
    const note = String((payload && payload.note) || '').trim();
    if (note.length > 100 || /[\r\n\0]/.test(note)) {
      return { ok: false, message: '备注最多 100 个字符，且不能包含换行' };
    }

    const config = {
      name,
      url: parsed.toString(),
      header,
      prefix,
      path: pathText,
      currency,
      scale: rawScale,
      note,
    };
    let normalized;
    try {
      normalized = await fetchCustomBalance(secret, config);
    } catch (err) {
      const pe = publicError(err);
      return { ok: false, message: [pe.message, pe.hint].filter(Boolean).join(' ') || '验证失败' };
    }

    let source;
    try {
      source = await vault.addCustomSource(config);
    } catch {
      return { ok: false, message: '无法保存自定义来源到本机加密保险库' };
    }
    let added;
    try {
      added = await vault.addEntries([
        {
          provider: `custom:${source.id}`,
          customSourceId: source.id,
          label: name,
          secret,
          keyHint: maskKey(secret),
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch {
      try {
        await vault.removeCustomSource(source.id);
      } catch {
        /* best effort rollback */
      }
      return { ok: false, message: '无法保存 API Key 到本机加密保险库' };
    }
    rebuildAccountsFromVault();
    const newId = added && added[0] ? added[0].id : null;
    if (newId) results[newId] = makeOkResult(normalized);
    applyStaticResults();
    broadcastState();
    refreshAll('vault-changed').catch(() => {});
    return { ok: true, state: onboardingSnapshot(), primary: normalized.primary };
  });

  ipcMain.handle('onboarding:removeSource', async (_event, rawProvider) => {
    const provider = String(rawProvider || '');
    const isCustom = provider.startsWith('custom:') && provider.length > 7;
    if (!KNOWN_VAULT_PROVIDERS.has(provider) && !isCustom) return { ok: false, message: '未知来源' };
    try {
      if (provider === 'aliyun') {
        if (vault && !vault.error) await vault.removeByProvider('aliyun');
        store.clearAliyunCredentials();
        await loadAliyunInfo();
        aliyunEpoch += 1;
      } else if (isCustom) {
        if (vault && !vault.error) await vault.removeCustomSource(provider.slice(7));
      } else if (vault && !vault.error) {
        await vault.removeByProvider(provider);
      }
    } catch {
      return { ok: false, message: '移除失败：无法写入加密保险库' };
    }
    rebuildAccountsFromVault();
    applyStaticResults();
    saveCacheNow();
    broadcastState();
    refreshAll('vault-changed').catch(() => {});
    return { ok: true, state: onboardingSnapshot() };
  });

  ipcMain.handle('onboarding:importLegacy', async () => {
    const file = readAccountsFile(store.data.apiPath);
    if (!file.records.length) {
      return { ok: false, message: file.error || '没有可导入的 api.txt' };
    }
    if (!vault || vault.error) return { ok: false, message: vault && vault.error ? vault.error : '保险库不可用' };
    const imported = await importLegacyRecords(file.records);
    if (!imported.ok) return imported;
    try {
      store.update({ legacyImportAttempted: true });
    } catch {
      /* non-fatal */
    }
    rebuildAccountsFromVault();
    applyStaticResults();
    broadcastState();
    refreshAll('vault-changed').catch(() => {});
    const parts = [];
    if (imported.imported > 0) parts.push(`已导入 ${imported.imported} 个 Key`);
    else parts.push('没有新的 Key 可导入');
    if (imported.skipped > 0) parts.push(`跳过 ${imported.skipped} 个已存在或不支持的条目`);
    return { ...imported, message: parts.join('，'), state: onboardingSnapshot() };
  });

  ipcMain.handle('onboarding:finish', () => {
    if (onboardingWin && !onboardingWin.isDestroyed()) onboardingWin.close();
    if (win && !win.isDestroyed()) {
      showWidget();
      win.focus();
    }
    refreshAll('onboarding-finish').catch(() => {});
    return { ok: true };
  });

  ipcMain.handle('onboarding:openConsole', async (_event, key) => {
    const url = CONSOLE_URLS[String(key)];
    if (!url) return false;
    try {
      await shell.openExternal(url);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('shell:openRecharge', async (_event, accountId) => {
    const wanted = String(accountId);
    const acct =
      buildGroupedAccounts(getRawAccountViews()).find((a) => a.id === wanted) ||
      accounts.find((a) => a.id === wanted);
    if (!acct || !acct.rechargeUrl) return false;
    try {
      await shell.openExternal(acct.rechargeUrl);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('shell:openDoc', async (_event, docKey) => {
    const url = ALLOWED_DOCS[String(docKey)];
    if (!url) return false;
    try {
      await shell.openExternal(url);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.on('window:hide', () => hideWidget());
  ipcMain.on('window:close', () => {
    if (win && !win.isDestroyed()) win.close();
  });
  ipcMain.on('window:resize', handleRendererResize);

  ipcMain.on('widget:ready', () => {
    windowReady = true;
    if (pendingNavigate && win && !win.isDestroyed()) {
      win.webContents.send('ui:navigate', pendingNavigate);
      pendingNavigate = null;
    }
    maybeCapture();
  });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
async function start() {
  Menu.setApplicationMenu(null);
  // The widget is always dark-glass; this also asks Windows for the dark
  // acrylic backdrop instead of the light system tint.
  nativeTheme.themeSource = 'dark';
  const defaultApiPath = path.join(app.getPath('desktop'), 'api.txt');
  const userDataDir = app.getPath('userData');
  store = new SettingsStore(userDataDir, { defaultApiPath, safeStorage });
  vault = new CredentialVault(userDataDir, safeStorage);
  const vaultOk = await vault.load();
  vaultError = vault.error;
  await loadAliyunInfo();

  registerIpc();

  // One-time migration for v1.1.x users: import their desktop api.txt into
  // the encrypted vault. The original file is intentionally left untouched.
  if (vaultOk && !store.data.legacyImportAttempted && vault.getEntries().length === 0) {
    const file = readAccountsFile(store.data.apiPath);
    let importedOk = true;
    if (file.records.length > 0) {
      const imported = await importLegacyRecords(file.records);
      importedOk = imported.ok;
      if (imported.ok && imported.imported > 0) {
        console.log(`[balance-dock] migrated ${imported.imported} legacy key(s) into encrypted vault`);
      }
    }
    if (importedOk) {
      try {
        store.update({ legacyImportAttempted: true });
      } catch {
        /* non-fatal */
      }
    }
  }

  rebuildAccountsFromVault();
  loadCacheFromDisk();
  applyStaticResults();
  onboardingFirstRun = accounts.length === 0 && !aliyunInfo.configured;

  if (!CAPTURE_PATH) {
    createTray();
  }
  createWindow();
  refreshAll('startup').catch(() => {});

  if (store.data.launchAtLogin) {
    try {
      applyAutoLaunch(true);
    } catch {
      /* non-fatal */
    }
  }
}

const gotLock = CAPTURE_PATH ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) showWidget();
  });

  app.whenReady().then(start).catch((err) => {
    console.error('[balance-dock] start failed:', err && err.message);
    app.exit(1);
  });

  app.on('activate', () => {
    if (win) showWidget();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    clearRefreshTimer();
    if (moveSaveTimer) {
      clearTimeout(moveSaveTimer);
      moveSaveTimer = null;
    }
    saveWindowPosition();
  });

  app.on('will-quit', () => {
    if (tray && !tray.isDestroyed()) tray.destroy();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
