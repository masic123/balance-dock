'use strict';

// Alibaba Cloud BSS OpenAPI — QueryAccountBalance (Version 2017-12-14, RPC style).
// A Model Studio / DashScope sk- or sk-ws- key cannot read account balance;
// the account-level balance is only available through a signed Alibaba Cloud
// OpenAPI request made with an AccessKey. No SDK dependency is required.

const crypto = require('node:crypto');
const { ProviderError } = require('./errors');

const ENDPOINT = 'https://business.aliyuncs.com/';
const API_VERSION = '2017-12-14';

/** RFC 3986 encoding as required by the Alibaba Cloud RPC signature spec. */
function percentEncode(value) {
  return encodeURIComponent(String(value)).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function buildSignedQuery(params, accessKeySecret, method = 'GET') {
  const canonicalized = Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join('&');
  const stringToSign = `${method}&${percentEncode('/')}&${percentEncode(canonicalized)}`;
  const signature = crypto
    .createHmac('sha1', `${accessKeySecret}&`)
    .update(stringToSign)
    .digest('base64');
  return `${canonicalized}&Signature=${percentEncode(signature)}`;
}

function buildParams(accessKeyId, { now = new Date(), nonce = crypto.randomUUID() } = {}) {
  return {
    Action: 'QueryAccountBalance',
    Version: API_VERSION,
    Format: 'JSON',
    AccessKeyId: accessKeyId,
    SignatureMethod: 'HMAC-SHA1',
    Timestamp: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    SignatureVersion: '1.0',
    SignatureNonce: nonce,
  };
}

function aliyunError(status, data) {
  const code = String((data && data.Code) || `HTTP_${status}`);
  const rawMessage = data && typeof data.Message === 'string' ? data.Message.trim() : '';
  const make = (message, extra = {}) =>
    new ProviderError(message, {
      code: extra.code || `aliyun_${code}`,
      hint: extra.hint || null,
      httpStatus: status || null,
      retryable: extra.retryable || false,
    });

  if (/InvalidAccessKeyId/i.test(code)) {
    return make('AccessKey ID 无效', {
      code: 'aliyun_invalid_ak',
      hint: '请检查 AccessKey ID 是否完整、是否已被禁用或删除。',
    });
  }
  if (/SignatureDoesNotMatch/i.test(code)) {
    return make('AccessKey Secret 不正确', {
      code: 'aliyun_bad_signature',
      hint: '请重新复制完整的 AccessKey Secret（注意不要多复制空格）。',
    });
  }
  if (/InvalidTimeStamp|InvalidDate/i.test(code)) {
    return make('系统时间不准确，签名已过期', {
      code: 'aliyun_clock_skew',
      hint: '请在 Windows 设置中同步系统时间后重试。',
      retryable: true,
    });
  }
  if (/NoPermission|NotAuthorized|Forbidden|NotApplicable/i.test(code)) {
    return make('该 AccessKey 没有余额查询权限', {
      code: 'aliyun_no_permission',
      hint: '请为对应 RAM 用户授予 bss:DescribeAcccount（QueryAccountBalance）权限。',
    });
  }
  if (/Throttl|FlowControl/i.test(code)) {
    return make('阿里云接口请求过于频繁', {
      code: 'aliyun_rate_limited',
      hint: '稍等片刻后点击刷新重试。',
      retryable: true,
    });
  }
  if (status >= 500) {
    return make('阿里云服务暂时不可用', {
      code: 'aliyun_upstream_error',
      retryable: true,
      hint: '这是平台侧的临时问题，稍后会自动重试。',
    });
  }
  return make(rawMessage ? `阿里云余额查询失败：${rawMessage.slice(0, 140)}` : `阿里云余额查询失败（${code}）`, {
    code: `aliyun_${code}`,
  });
}

/**
 * @param {{accessKeyId: string, accessKeySecret: string}} credentials
 * @returns {Promise<{availableAmount:number, availableCashAmount:number,
 *   creditAmount:number, mybankCreditAmount:number, currency:string}>}
 */
async function queryAccountBalance(credentials, { fetchImpl = fetch, now = new Date(), nonce, timeout = 15000 } = {}) {
  const accessKeyId = String((credentials && credentials.accessKeyId) || '').trim();
  const accessKeySecret = String((credentials && credentials.accessKeySecret) || '').trim();
  if (!accessKeyId || !accessKeySecret) {
    throw new ProviderError('缺少阿里云 AccessKey', { code: 'aliyun_missing_credentials' });
  }

  const params = buildParams(accessKeyId, { now, nonce: nonce || crypto.randomUUID() });
  const query = buildSignedQuery(params, accessKeySecret);
  let res;
  try {
    res = await fetchImpl(`${ENDPOINT}?${query}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ProviderError('阿里云接口请求超时', {
        code: 'aliyun_timeout',
        retryable: true,
        hint: '稍后会自动重试。',
      });
    }
    throw new ProviderError('无法连接阿里云接口', {
      code: 'aliyun_network',
      retryable: true,
      hint: '请检查网络连接或代理设置，稍后会自动重试。',
    });
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || data.Success === false || (data.Code !== undefined && String(data.Code) !== '200')) {
    throw aliyunError(res.status, data);
  }
  const d = data.Data;
  if (!d || typeof d !== 'object') {
    throw new ProviderError('阿里云返回的余额数据为空', { code: 'aliyun_bad_response' });
  }

  const availableAmount = Number(d.AvailableAmount ?? d.AvailableCashAmount);
  if (!Number.isFinite(availableAmount)) {
    throw new ProviderError('阿里云返回的余额格式异常', { code: 'aliyun_bad_response' });
  }
  return {
    availableAmount,
    availableCashAmount: Number(d.AvailableCashAmount || 0),
    creditAmount: Number(d.CreditAmount || 0),
    mybankCreditAmount: Number(d.MybankCreditAmount || 0),
    currency: d.Currency || 'CNY',
  };
}

module.exports = { queryAccountBalance, buildSignedQuery, buildParams, percentEncode, ENDPOINT };
