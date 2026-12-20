'use strict';

const { ProviderError, redact } = require('./errors');
const { formatMoney } = require('./format');

const TIMEOUT_MS = 15000;

function extractServerMessage(data) {
  if (!data || typeof data !== 'object') return '';
  const candidates = [
    data.error && typeof data.error === 'object' ? data.error.message : null,
    typeof data.error === 'string' ? data.error : null,
    data.message,
    data.msg,
    data.base_resp && data.base_resp.status_msg,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return redact(c.trim()).slice(0, 180);
  }
  return '';
}

function httpError(status, data) {
  const opts = { httpStatus: status, code: `http_${status}` };
  if (status === 401) {
    return new ProviderError('API Key 无效或已过期', {
      ...opts,
      code: 'unauthorized',
      hint: '请在对应平台控制台检查或重新生成 Key。',
    });
  }
  if (status === 403) {
    return new ProviderError('该 Key 无权查询余额', {
      ...opts,
      code: 'forbidden',
      hint: '请确认 Key 的权限或账户状态。',
    });
  }
  if (status === 429) {
    return new ProviderError('请求过于频繁', {
      ...opts,
      code: 'rate_limited',
      retryable: true,
      hint: '稍等片刻后点击刷新重试。',
    });
  }
  if (status === 404 || status === 405) {
    return new ProviderError('平台余额接口暂不可用', {
      ...opts,
      code: 'endpoint_unavailable',
      hint: '平台可能调整了接口，请稍后重试或更新组件。',
    });
  }
  if (status >= 500) {
    return new ProviderError('平台服务暂时不可用', {
      ...opts,
      code: 'upstream_error',
      retryable: true,
      hint: '这是平台侧的临时问题，稍后会自动重试。',
    });
  }
  const server = extractServerMessage(data);
  return new ProviderError(server || `余额查询失败（HTTP ${status}）`, { ...opts, retryable: false });
}

async function requestJson(url, { headers = {}, fetchImpl = fetch, timeout = TIMEOUT_MS } = {}) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ProviderError('请求超时', {
        code: 'timeout',
        retryable: true,
        hint: '网络可能不稳定，稍后会自动重试。',
      });
    }
    throw new ProviderError('网络连接失败', {
      code: 'network',
      retryable: true,
      hint: '请检查网络连接或代理设置，稍后会自动重试。',
    });
  }

  let text;
  try {
    text = await res.text();
  } catch {
    throw new ProviderError('读取平台响应失败', { code: 'network', retryable: true });
  }

  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }

  if (!res.ok) throw httpError(res.status, data);
  if (data === null || typeof data !== 'object') {
    throw new ProviderError('平台返回了无法解析的数据', {
      code: 'bad_response',
      httpStatus: res.status,
    });
  }
  return data;
}

function numberFrom(value, label) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) {
    throw new ProviderError(`平台返回的${label || '金额'}格式异常`, { code: 'bad_response' });
  }
  return n;
}

function bearer(key) {
  return { Authorization: `Bearer ${key}` };
}

function toneForAmount(amount) {
  return amount < 0 ? 'negative' : 'normal';
}

// ---------------------------------------------------------------------------
// DeepSeek  GET https://api.deepseek.com/user/balance
// ---------------------------------------------------------------------------
async function fetchDeepSeek(key, { fetchImpl = fetch } = {}) {
  const data = await requestJson('https://api.deepseek.com/user/balance', {
    headers: bearer(key),
    fetchImpl,
  });
  if (!Array.isArray(data.balance_infos) || data.balance_infos.length === 0) {
    throw new ProviderError('DeepSeek 返回的余额数据为空', { code: 'bad_response' });
  }
  const info = data.balance_infos.find((b) => b && b.currency === 'CNY') || data.balance_infos[0];
  const currency = info.currency || 'CNY';
  const amount = numberFrom(info.total_balance, '余额');
  const granted = Number(info.granted_balance || 0);
  const toppedUp = Number(info.topped_up_balance || 0);
  const available = data.is_available !== false;

  const badges = [];
  if (!available) badges.push({ text: '不可用', tone: 'danger' });
  if (amount < 0) badges.push({ text: '欠费', tone: 'danger' });

  return {
    amount,
    currency,
    primary: formatMoney(amount, currency),
    tone: toneForAmount(amount),
    sub: `充值 ${formatMoney(toppedUp, currency)} · 赠金 ${formatMoney(granted, currency)}`,
    badges,
    details: [
      { label: '可用余额', value: formatMoney(amount, currency) },
      { label: '充值余额', value: formatMoney(toppedUp, currency) },
      { label: '赠金余额', value: formatMoney(granted, currency) },
      { label: '账户状态', value: available ? '可用' : '不可用' },
    ],
    warning: available ? null : '账户当前不可用',
  };
}

// ---------------------------------------------------------------------------
// Kimi / Moonshot  GET https://api.moonshot.cn/v1/users/me/balance
// ---------------------------------------------------------------------------
async function fetchKimi(key, { fetchImpl = fetch } = {}) {
  const data = await requestJson('https://api.moonshot.cn/v1/users/me/balance', {
    headers: bearer(key),
    fetchImpl,
  });
  if (data.code !== undefined && Number(data.code) !== 0) {
    throw new ProviderError(extractServerMessage(data) || 'Kimi 余额查询失败', { code: 'provider_error' });
  }
  if (data.status === false || !data.data) {
    throw new ProviderError(extractServerMessage(data) || 'Kimi 返回的余额数据为空', { code: 'bad_response' });
  }
  const d = data.data;
  const amount = numberFrom(d.available_balance, '可用余额');
  const cash = Number(d.cash_balance || 0);
  const voucher = Number(d.voucher_balance || 0);

  const badges = [];
  if (cash < 0) badges.push({ text: '欠费', tone: 'danger' });
  else if (amount <= 0) badges.push({ text: '余额不足', tone: 'danger' });

  return {
    amount,
    currency: 'CNY',
    primary: formatMoney(amount, 'CNY'),
    tone: toneForAmount(amount),
    sub: `现金 ${formatMoney(cash, 'CNY')} · 代金券 ${formatMoney(voucher, 'CNY')}`,
    badges,
    details: [
      { label: '可用余额', value: formatMoney(amount, 'CNY') },
      { label: '现金余额', value: formatMoney(cash, 'CNY') },
      { label: '代金券余额', value: formatMoney(voucher, 'CNY') },
    ],
    warning: amount <= 0 ? '可用余额不足' : null,
  };
}

// ---------------------------------------------------------------------------
// MiniMax  GET https://api.minimax.cn/account/query_balance
// This is the wallet endpoint used by MiniMax's official CLI for sk-api- keys.
// ---------------------------------------------------------------------------
async function fetchMiniMax(key, { fetchImpl = fetch } = {}) {
  const data = await requestJson('https://api.minimax.cn/account/query_balance', {
    headers: bearer(key),
    fetchImpl,
  });
  const statusCode = data.base_resp ? Number(data.base_resp.status_code) : 0;
  if (statusCode !== 0) {
    const server = extractServerMessage(data);
    if (statusCode === 1004) {
      throw new ProviderError('API Key 无效或已过期', {
        code: 'unauthorized',
        hint: '请检查 MiniMax API Key 是否正确。',
      });
    }
    if (statusCode === 1002) {
      throw new ProviderError('请求过于频繁', { code: 'rate_limited', retryable: true });
    }
    throw new ProviderError(server || 'MiniMax 余额查询失败', { code: 'provider_error' });
  }
  const amount = numberFrom(data.available_amount, '可用余额');
  const cash = Number(data.cash_balance || 0);
  const voucher = Number(data.voucher_balance || 0);
  const credit = Number(data.credit_balance || 0);
  const owed = Number(data.owed_amount || 0);

  const badges = [];
  if (owed > 0 || amount < 0) badges.push({ text: '欠费', tone: 'danger' });
  else if (amount <= 0) badges.push({ text: '余额不足', tone: 'warn' });

  return {
    amount,
    currency: 'CNY',
    primary: formatMoney(amount, 'CNY'),
    tone: toneForAmount(amount),
    sub: owed > 0
      ? `现金 ${formatMoney(cash, 'CNY')} · 欠费 ${formatMoney(owed, 'CNY')}`
      : `现金 ${formatMoney(cash, 'CNY')} · 代金券 ${formatMoney(voucher, 'CNY')}`,
    badges,
    details: [
      { label: '可用余额', value: formatMoney(amount, 'CNY') },
      { label: '现金余额', value: formatMoney(cash, 'CNY') },
      { label: '通用代金券', value: formatMoney(voucher, 'CNY') },
      { label: '授信额度', value: formatMoney(credit, 'CNY') },
      { label: '欠费金额', value: formatMoney(owed, 'CNY') },
    ],
    warning: owed > 0 ? `账户欠费 ${formatMoney(owed, 'CNY')}` : null,
  };
}

// ---------------------------------------------------------------------------
// 蝶祈云中转站  GET https://cfapi.dieqiyun.top/v1/usage
// The site's wallet balance is account-level: the API key only identifies the
// account, so every key belonging to this relay reports the same balance.
// The response also contains per-key usage data, of which we only surface the
// account's wallet balance and today's actual cost.
// ---------------------------------------------------------------------------
async function fetchDieQiYun(key, { fetchImpl = fetch } = {}) {
  const data = await requestJson('https://cfapi.dieqiyun.top/v1/usage', {
    headers: bearer(key),
    fetchImpl,
  });
  if (data.isValid === false || data.is_active === false) {
    throw new ProviderError('蝶祈云 API Key 已失效', {
      code: 'unauthorized',
      hint: '请到蝶祈云控制台检查该 Key 的状态。',
    });
  }
  const rawAmount = data.balance ?? data.remaining ?? (data.quota ? data.quota.remaining : undefined);
  if (rawAmount === undefined || rawAmount === null) {
    throw new ProviderError('蝶祈云没有返回余额字段', { code: 'bad_response' });
  }
  const amount = numberFrom(rawAmount, '余额');
  // The relay's API labels its wallet as "USD", but the operator confirms the
  // wallet is actually settled in RMB. Always show and total it as CNY.
  const currency = 'CNY';
  const planName = data.planName || '钱包余额';
  const today = data.usage && data.usage.today;
  const todayCostRaw = today ? (today.actual_cost ?? today.cost) : undefined;
  const todayCost = Number.isFinite(Number(todayCostRaw)) ? Number(todayCostRaw) : null;
  const totalRaw = data.usage && data.usage.total ? (data.usage.total.actual_cost ?? data.usage.total.cost) : undefined;
  const totalCost = Number.isFinite(Number(totalRaw)) ? Number(totalRaw) : null;

  const badges = [];
  if (amount < 0) badges.push({ text: '欠费', tone: 'danger' });
  else if (amount <= 0) badges.push({ text: '余额不足', tone: 'warn' });

  return {
    amount,
    currency,
    primary: formatMoney(amount, currency),
    tone: toneForAmount(amount),
    sub: todayCost !== null ? `${planName} · 今日 ${formatMoney(todayCost, currency)}` : `${planName} · ${currency}`,
    badges,
    details: [
      { label: '可用余额', value: formatMoney(amount, currency) },
      { label: '钱包类型', value: planName },
      ...(todayCost !== null ? [{ label: '今日消费', value: formatMoney(todayCost, currency) }] : []),
      ...(totalCost !== null ? [{ label: '累计消费', value: formatMoney(totalCost, currency) }] : []),
      { label: '来源', value: '蝶祈云中转站 · 账户钱包（同一账号多个 Key 共用）' },
    ],
    warning: amount <= 0 ? '钱包余额不足' : null,
  };
}

// ---------------------------------------------------------------------------
// User-defined HTTP JSON balance endpoint (GET, HTTPS).
// This is the generic extension point for any other vendor or relay.
// ---------------------------------------------------------------------------
const CUSTOM_BALANCE_PATHS = [
  'balance',
  'remaining',
  'available_balance',
  'availableBalance',
  'total_balance',
  'totalBalance',
  'data.balance',
  'data.remaining',
  'data.available_balance',
  'data.availableBalance',
  'data.total_balance',
  'data.totalBalance',
  'data.data.balance',
  'data.data.remaining',
  'result.balance',
  'result.remaining',
  'data.balance_infos[0].total_balance',
  'balance_infos[0].total_balance',
  'data.balance_infos[0].remaining',
  'balance_infos[0].remaining',
  'data.quota.remaining',
  'quota.remaining',
  'data.wallet.balance',
  'wallet.balance',
];

function readJsonPath(data, pathText) {
  if (typeof pathText !== 'string' || !pathText.trim()) return undefined;
  const normalized = pathText
    .trim()
    .replace(/^\$\.?/, '')
    .replace(/\[['"]?([^\]'"]+)['"]?\]/g, '.$1');
  let cur = data;
  for (const token of normalized.split('.').filter(Boolean)) {
    if (['__proto__', 'prototype', 'constructor'].includes(token)) return undefined;
    if (
      cur === null ||
      cur === undefined ||
      (typeof cur !== 'object' && typeof cur !== 'function') ||
      !Object.prototype.hasOwnProperty.call(cur, token)
    ) {
      return undefined;
    }
    cur = cur[token];
  }
  return cur;
}

function numericFromFlexible(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  let cleaned = value.trim().replace(/[,\s\u00a0]/g, '');
  let negative = false;
  if (cleaned.startsWith('-') || cleaned.startsWith('+')) {
    negative = cleaned.startsWith('-');
    cleaned = cleaned.slice(1);
  }
  cleaned = cleaned
    .replace(/^(?:[¥$€£]|CNY|USD|RMB)/i, '')
    .replace(/(?:CNY|USD|RMB|元)$/i, '');
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

function topLevelKeys(data) {
  if (!data || typeof data !== 'object') return '';
  return Object.keys(data).slice(0, 10).join(', ');
}

async function fetchCustomBalance(key, source, { fetchImpl = fetch } = {}) {
  if (!source || typeof source.url !== 'string' || !source.url) {
    throw new ProviderError('自定义来源缺少余额接口地址', { code: 'bad_config' });
  }
  const header = String(source.header || 'Authorization').trim();
  const prefix = source.prefix === undefined || source.prefix === null
    ? header.toLowerCase() === 'authorization' ? 'Bearer ' : ''
    : String(source.prefix);
  const headers = { [header]: `${prefix}${key}` };
  const data = await requestJson(source.url, { headers, fetchImpl });

  const configuredPath = typeof source.path === 'string' ? source.path.trim() : '';
  let usedPath = configuredPath;
  let raw;
  if (usedPath) {
    raw = readJsonPath(data, usedPath);
  } else {
    for (const candidate of CUSTOM_BALANCE_PATHS) {
      const value = readJsonPath(data, candidate);
      if (numericFromFlexible(value) !== null) {
        raw = value;
        usedPath = candidate;
        break;
      }
    }
  }
  let amount = numericFromFlexible(raw);
  if (amount === null) {
    const fields = topLevelKeys(data);
    throw new ProviderError(
      configuredPath ? `返回的 JSON 中没有数值字段“${configuredPath}”` : '返回的 JSON 中没有找到余额字段',
      {
        code: 'bad_response',
        hint: fields ? `顶层字段：${fields}。可手动填写 JSON 字段路径，例如 data.balance。` : '请确认接口返回的是 JSON 余额数据。',
      }
    );
  }
  const configuredScale = Number(source.scale);
  const scale = Number.isFinite(configuredScale) && configuredScale > 0 ? configuredScale : 1;
  amount *= scale;
  const currency = String(source.currency || 'CNY').toUpperCase();
  const host = new URL(source.url).host;
  const badges = [];
  if (amount < 0) badges.push({ text: '欠费', tone: 'danger' });
  else if (amount <= 0) badges.push({ text: '余额不足', tone: 'warn' });
  const note = typeof source.note === 'string' && source.note.trim() ? source.note.trim() : `自定义余额接口 · ${host}`;

  return {
    amount,
    currency,
    primary: formatMoney(amount, currency),
    tone: toneForAmount(amount),
    sub: note,
    badges,
    details: [
      { label: '可用余额', value: formatMoney(amount, currency) },
      { label: '余额接口', value: host },
      { label: 'JSON 字段', value: usedPath || '未识别' },
      { label: '显示币种', value: currency },
    ],
    warning: amount <= 0 ? '可用余额不足' : null,
  };
}

/** Normalize the BSS QueryAccountBalance payload shared by qwen & bailian. */
function normalizeAliyun(raw) {
  const amount = numberFrom(raw.availableAmount, '可用额度');
  const currency = raw.currency || 'CNY';
  const cash = Number(raw.availableCashAmount || 0);
  const credit = Number(raw.creditAmount || 0);

  return {
    amount,
    currency,
    primary: formatMoney(amount, currency),
    tone: toneForAmount(amount),
    sub: `现金 ${formatMoney(cash, currency)} · 信控 ${formatMoney(credit, currency)}`,
    badges: amount < 0 ? [{ text: '欠费', tone: 'danger' }] : [],
    details: [
      { label: '可用额度', value: formatMoney(amount, currency) },
      { label: '现金余额', value: formatMoney(cash, currency) },
      { label: '信控额度', value: formatMoney(credit, currency) },
      { label: '账户范围', value: '阿里云账户余额（与通义千问 / 百炼共用）' },
    ],
    warning: amount < 0 ? '阿里云账户余额为负' : null,
  };
}

module.exports = {
  fetchDeepSeek,
  fetchKimi,
  fetchMiniMax,
  fetchDieQiYun,
  fetchCustomBalance,
  readJsonPath,
  normalizeAliyun,
  requestJson,
  extractServerMessage,
  httpError,
};
