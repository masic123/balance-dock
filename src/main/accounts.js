'use strict';

const fs = require('node:fs');

const RECHARGE = {
  deepseek: 'https://platform.deepseek.com/top_up',
  kimi: 'https://platform.kimi.com/console/pay',
  minimax: 'https://platform.minimax.cn/user-center/payment/balance',
  aliyun: 'https://billing-cost.console.aliyun.com/fortune/fund-management/recharge',
  dieqiyun: 'https://www.dieqiyun.top/keys',
  tju: 'https://ai.tju.edu.cn',
};

const PLATFORMS = {
  deepseek: { platform: 'deepseek', platformName: 'DeepSeek', kind: 'money' },
  kimi: { platform: 'kimi', platformName: 'Kimi', kind: 'money' },
  minimax: { platform: 'minimax', platformName: 'MiniMax', kind: 'money' },
  aliyun: { platform: 'aliyun', platformName: '阿里云', kind: 'money' },
  dieqiyun: { platform: 'dieqiyun', platformName: '蝶祈云', kind: 'money' },
  tju: { platform: 'tju', platformName: '天大智算', kind: 'quota' },
  unknown: { platform: 'unknown', platformName: '未知服务', kind: 'unknown' },
};

const BRAND_GLYPHS = {
  deepseek: 'DS',
  kimi: 'K',
  qwen: 'Q',
  minimax: 'M',
  bailian: '百',
  aliyun: '云',
  dieqiyun: '蝶',
  tju: '天',
  unknown: '?',
};

/**
 * Map the user's own labels in api.txt to the right balance connector and to
 * the visual identity used by the widget.
 */
function identify(name) {
  const raw = String(name || '').trim();
  const lower = raw.toLowerCase().replace(/\s+/g, '');

  if (lower.includes('deepseek') || raw.includes('深度求索')) {
    const m = lower.match(/^deepseek[-_]?(\d+)?$/);
    let displayName = raw;
    if (m) {
      const n = m[1];
      displayName = n && n !== '1' ? `DeepSeek ${n}` : 'DeepSeek';
    } else if (lower === 'deepseek') {
      displayName = 'DeepSeek';
    }
    return { ...PLATFORMS.deepseek, brand: 'deepseek', displayName };
  }
  if (lower.includes('kimi') || lower.includes('moonshot') || raw.includes('月之暗面')) {
    return { ...PLATFORMS.kimi, brand: 'kimi', displayName: 'Kimi' };
  }
  if (lower.includes('qwen') || raw.includes('通义') || raw.includes('千问')) {
    return {
      ...PLATFORMS.aliyun,
      brand: 'qwen',
      displayName: '通义千问',
      rechargeUrl: RECHARGE.aliyun,
      linkLabel: '打开阿里云充值页面',
    };
  }
  if (lower.includes('minimax') || raw.includes('海螺')) {
    return { ...PLATFORMS.minimax, brand: 'minimax', displayName: 'MiniMax' };
  }
  if (lower.includes('dieqiyun') || lower.includes('dieqi') || raw.includes('蝶祈') || raw.includes('蝶奇')) {
    return {
      ...PLATFORMS.dieqiyun,
      brand: 'dieqiyun',
      displayName: '蝶祈云',
      rechargeUrl: RECHARGE.dieqiyun,
      linkLabel: '打开蝶祈云 API 密钥页',
    };
  }
  if (lower.includes('bailian') || raw.includes('百炼') || lower.includes('aliyun') || raw.includes('阿里云')) {
    return {
      ...PLATFORMS.aliyun,
      brand: 'bailian',
      displayName: '阿里云百炼',
      rechargeUrl: RECHARGE.aliyun,
      linkLabel: '打开阿里云充值页面',
    };
  }
  if (lower === 'tju' || raw.includes('天大') || raw.includes('天津大学')) {
    return { ...PLATFORMS.tju, brand: 'tju', displayName: '天大智算' };
  }
  return { ...PLATFORMS.unknown, brand: 'unknown', displayName: raw };
}

function maskKey(key) {
  const tail = String(key || '').slice(-4);
  return `••••${tail}`;
}

/**
 * Parse the user's plain-text notes. Only lines shaped like
 *   name：sk-...   (or tk-...)
 * are treated as accounts; headings, recharge links and comments are ignored.
 * The returned records include the secret and must stay in the main process.
 */
function parseAccounts(text) {
  const records = [];
  const usedIds = new Set();
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Split at the first full-width or ASCII colon.
    const full = trimmed.indexOf('：');
    const ascii = trimmed.indexOf(':');
    let sep = -1;
    if (full >= 0 && ascii >= 0) sep = Math.min(full, ascii);
    else sep = Math.max(full, ascii);
    if (sep <= 0) continue;

    const name = trimmed.slice(0, sep).trim();
    const key = trimmed.slice(sep + 1).trim();
    if (!name || name.length > 60) continue;
    if (!/^(?:sk|tk)-[A-Za-z0-9._-]{8,}$/.test(key)) continue;

    const info = identify(name);
    let id = name;
    let n = 2;
    while (usedIds.has(id)) id = `${name} (${n++})`;
    usedIds.add(id);

    records.push({
      id,
      name,
      key,
      keyHint: maskKey(key),
      provider: info.platform,
      brand: info.brand,
      displayName: info.displayName,
      kind: info.kind,
      glyph: BRAND_GLYPHS[info.brand] || '?',
      rechargeUrl: info.rechargeUrl || RECHARGE[info.platform] || null,
      linkLabel: info.linkLabel || (info.platform === 'tju' ? '打开天津大学智能体广场' : '打开充值页面'),
    });
  }
  return records;
}

/** Build only the non-secret view of an account for the renderer. */
function publicAccount(record) {
  return {
    id: record.id,
    name: record.name,
    displayName: record.displayName,
    provider: record.provider,
    brand: record.brand,
    glyph: record.glyph,
    kind: record.kind,
    keyHint: record.keyHint,
    rechargeUrl: record.rechargeUrl,
    linkLabel: record.linkLabel,
  };
}

function defaultLabelForProvider(provider) {
  if (provider === 'dieqiyun') return '蝶祈云';
  if (provider === 'aliyun') return 'qwen';
  if (provider === 'tju') return 'tju';
  return provider;
}

/**
 * Build the main-process account view from a decrypted vault entry.
 * The provider stored in the vault is authoritative; a legacy/custom label is
 * only used for display and never causes the key to be routed elsewhere.
 */
function accountFromVaultEntry(entry) {
  const provider = String((entry && entry.provider) || '');
  if (!provider || provider === 'unknown' || !PLATFORMS[provider]) return null;
  const rawLabel = String((entry && entry.label) || '').trim();
  let info = identify(rawLabel || defaultLabelForProvider(provider));
  if (info.platform !== provider) info = identify(defaultLabelForProvider(provider));
  if (info.platform !== provider) return null;
  const secret = String((entry && entry.secret) || '');
  if (!secret) return null;
  return {
    id: entry.id,
    name: rawLabel || info.displayName,
    key: secret,
    keyHint: entry.keyHint || maskKey(secret),
    provider,
    brand: info.brand,
    displayName: info.displayName,
    kind: info.kind,
    glyph: BRAND_GLYPHS[info.brand] || BRAND_GLYPHS[provider] || '?',
    rechargeUrl: info.rechargeUrl || RECHARGE[provider] || null,
    linkLabel:
      info.linkLabel ||
      (provider === 'tju'
        ? '打开天津大学智能体广场'
        : provider === 'aliyun'
          ? '打开阿里云充值页面'
          : provider === 'dieqiyun'
            ? '打开蝶祈云 API 密钥页'
            : '打开充值页面'),
  };
}

/**
 * A new-style Aliyun user can configure only an account-level AccessKey.
 * This synthetic record gives the grouped view an Alibaba source to render.
 */
function accountForAliyunAccessKey() {
  return {
    id: 'aliyun-access-key',
    name: '阿里云账户',
    key: '',
    keyHint: 'AccessKey',
    provider: 'aliyun',
    brand: 'qwen',
    displayName: '通义千问',
    kind: 'money',
    glyph: 'Q',
    rechargeUrl: RECHARGE.aliyun,
    linkLabel: '打开阿里云充值页面',
  };
}

/**
 * Build an account record for a user-defined HTTP balance source. The source
 * config is stored next to the encrypted credentials; the provider key is
 * `custom:<sourceId>` so every custom source gets its own grouped row.
 */
function accountFromCustomEntry(entry, source) {
  if (!entry || !source || !source.id) return null;
  const secret = String(entry.secret || '');
  if (!secret) return null;
  const name = String(source.name || '自定义来源').trim() || '自定义来源';
  const glyph = (Array.from(name)[0] || '自').toUpperCase();
  return {
    id: entry.id,
    name: entry.label || name,
    key: secret,
    keyHint: entry.keyHint || maskKey(secret),
    provider: `custom:${source.id}`,
    brand: 'custom',
    displayName: name,
    kind: 'money',
    glyph,
    rechargeUrl: null,
    linkLabel: null,
  };
}

function readAccountsFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return { records: [], exists: false, error: '所选路径不是文件', mtimeMs: null };
    }
    const text = fs.readFileSync(filePath, 'utf8');
    const records = parseAccounts(text);
    if (records.length === 0) {
      return {
        records,
        exists: true,
        error: '文件中没有识别到 API Key（格式：名称：sk-…）',
        mtimeMs: stat.mtimeMs,
      };
    }
    return { records, exists: true, error: null, mtimeMs: stat.mtimeMs };
  } catch (err) {
    const missing = err && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
    return {
      records: [],
      exists: false,
      error: missing ? '找不到 api.txt，请检查文件是否还在桌面' : '无法读取 api.txt，请检查文件权限',
      mtimeMs: null,
    };
  }
}

module.exports = {
  RECHARGE,
  PLATFORMS,
  BRAND_GLYPHS,
  identify,
  parseAccounts,
  publicAccount,
  defaultLabelForProvider,
  accountFromVaultEntry,
  accountForAliyunAccessKey,
  accountFromCustomEntry,
  readAccountsFile,
  maskKey,
};
