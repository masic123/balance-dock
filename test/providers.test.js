'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  fetchDeepSeek,
  fetchKimi,
  fetchMiniMax,
  fetchDieQiYun,
  fetchCustomBalance,
  readJsonPath,
  normalizeAliyun,
} = require('../src/main/providers');

function mockFetch(body, status = 200) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  impl.calls = calls;
  return impl;
}

test('DeepSeek parses balance_infos and keeps breakdown', async () => {
  const fetchImpl = mockFetch({
    is_available: true,
    balance_infos: [
      { currency: 'CNY', total_balance: '6.43', granted_balance: '0.50', topped_up_balance: '5.93' },
    ],
  });
  const r = await fetchDeepSeek('sk-test-key', { fetchImpl });
  assert.equal(r.amount, 6.43);
  assert.equal(r.primary, '¥6.43');
  assert.equal(r.sub, '充值 ¥5.93 · 赠金 ¥0.50');
  assert.equal(fetchImpl.calls[0].url, 'https://api.deepseek.com/user/balance');
  assert.equal(fetchImpl.calls[0].options.headers.Authorization, 'Bearer sk-test-key');
});

test('DeepSeek marks unavailable accounts', async () => {
  const fetchImpl = mockFetch({
    is_available: false,
    balance_infos: [{ currency: 'CNY', total_balance: '0', granted_balance: '0', topped_up_balance: '0' }],
  });
  const r = await fetchDeepSeek('sk-test-key', { fetchImpl });
  assert.equal(r.warning, '账户当前不可用');
  assert.ok(r.badges.some((b) => b.text === '不可用'));
});

test('Kimi uses available_balance and keeps cash / voucher split', async () => {
  const fetchImpl = mockFetch({
    code: 0,
    data: { available_balance: 8.76008, voucher_balance: 0, cash_balance: 8.76008 },
    scode: '0x0',
    status: true,
  });
  const r = await fetchKimi('sk-test-key', { fetchImpl });
  assert.equal(r.primary, '¥8.76');
  assert.equal(r.sub, '现金 ¥8.76 · 代金券 ¥0.00');
  assert.equal(fetchImpl.calls[0].url, 'https://api.moonshot.cn/v1/users/me/balance');
});

test('Kimi flags zero or negative available balance', async () => {
  const fetchImpl = mockFetch({
    code: 0,
    data: { available_balance: 0, voucher_balance: 0, cash_balance: 0 },
    status: true,
  });
  const r = await fetchKimi('sk-test-key', { fetchImpl });
  assert.ok(r.badges.some((b) => b.text === '余额不足'));
});

test('MiniMax uses account/query_balance and surfaces owed amount', async () => {
  const fetchImpl = mockFetch({
    available_amount: '-0.06',
    cash_balance: '0.00',
    voucher_balance: '0.00',
    credit_balance: '0.00',
    owed_amount: '0.06',
    balance_alert_switch: true,
    balance_alert_threshold: '2',
    base_resp: { status_code: 0, status_msg: 'success' },
  });
  const r = await fetchMiniMax('sk-api-test', { fetchImpl });
  assert.equal(r.amount, -0.06);
  assert.equal(r.primary, '-¥0.06');
  assert.equal(r.tone, 'negative');
  assert.equal(r.sub, '现金 ¥0.00 · 欠费 ¥0.06');
  assert.ok(r.badges.some((b) => b.text === '欠费'));
  assert.equal(fetchImpl.calls[0].url, 'https://api.minimax.cn/account/query_balance');
});

test('MiniMax maps base_resp 1004 to unauthorized', async () => {
  const fetchImpl = mockFetch({ base_resp: { status_code: 1004, status_msg: 'authorization failed' } });
  await assert.rejects(fetchMiniMax('sk-api-test', { fetchImpl }), (err) => err.code === 'unauthorized');
});

test('HTTP 401 becomes a friendly provider error', async () => {
  const fetchImpl = mockFetch({ error: { message: 'Authentication Fails' } }, 401);
  await assert.rejects(fetchDeepSeek('sk-test-key', { fetchImpl }), (err) => {
    assert.equal(err.code, 'unauthorized');
    assert.equal(err.message, 'API Key 无效或已过期');
    return true;
  });
});

test('HTTP 429 is marked retryable', async () => {
  const fetchImpl = mockFetch({ error: { message: 'rate limit' } }, 429);
  await assert.rejects(fetchKimi('sk-test-key', { fetchImpl }), (err) => err.retryable === true);
});

test('malformed JSON is rejected without leaking content', async () => {
  const fetchImpl = async () => new Response('<html>oops</html>', { status: 200 });
  await assert.rejects(fetchDeepSeek('sk-test-key', { fetchImpl }), (err) => err.code === 'bad_response');
});

test('custom balance endpoint auto-detects a nested balance with Bearer auth', async () => {
  const fetchImpl = mockFetch({ code: 0, data: { remaining: '12.5', currency: 'USD' } });
  const source = {
    name: 'My Relay',
    url: 'https://api.example.test/v1/balance',
    header: 'Authorization',
    prefix: 'Bearer ',
    path: '',
    currency: 'CNY',
    scale: 1,
    note: '',
  };
  const r = await fetchCustomBalance('custom-secret-key', source, { fetchImpl });
  assert.equal(r.amount, 12.5);
  assert.equal(r.currency, 'CNY');
  assert.equal(r.primary, '¥12.50');
  assert.equal(fetchImpl.calls[0].url, 'https://api.example.test/v1/balance');
  assert.equal(fetchImpl.calls[0].options.headers.Authorization, 'Bearer custom-secret-key');
  assert.equal(r.details.find((d) => d.label === 'JSON 字段').value, 'data.remaining');
});

test('custom balance endpoint honors manual path, x-api-key header, scale and currency', async () => {
  const fetchImpl = mockFetch({ wallet: { balanceCents: 1234 } });
  const source = {
    name: 'Other Vendor',
    url: 'https://billing.example.test/api/me',
    header: 'x-api-key',
    prefix: '',
    path: 'wallet.balanceCents',
    currency: 'USD',
    scale: 0.01,
    note: '工作账户',
  };
  const r = await fetchCustomBalance('token-not-starting-with-sk', source, { fetchImpl });
  assert.equal(r.amount, 12.34);
  assert.equal(r.primary, '$12.34');
  assert.equal(r.sub, '工作账户');
  assert.equal(fetchImpl.calls[0].options.headers['x-api-key'], 'token-not-starting-with-sk');
  assert.equal(fetchImpl.calls[0].options.headers.Authorization, undefined);
});

test('custom balance endpoint reports missing JSON path without leaking response values', async () => {
  const fetchImpl = mockFetch({ secretDebug: 'do-not-echo-this', nested: { balance: 3.21 } });
  const source = {
    name: 'Broken Path',
    url: 'https://api.example.test/balance',
    header: 'Authorization',
    prefix: 'Bearer ',
    path: 'data.balance',
    currency: 'CNY',
    scale: 1,
  };
  await assert.rejects(
    () => fetchCustomBalance('my-secret', source, { fetchImpl }),
    (err) => err.message.includes('data.balance') && !JSON.stringify(err).includes('do-not-echo-this') && String(err.hint).includes('secretDebug')
  );
});

test('readJsonPath supports bracket indices and refuses prototype keys', () => {
  const data = { data: { balance_infos: [{ total_balance: '9.99' }] } };
  assert.equal(readJsonPath(data, 'data.balance_infos[0].total_balance'), '9.99');
  assert.equal(readJsonPath(data, '$.data.balance_infos[0].total_balance'), '9.99');
  assert.equal(readJsonPath(data, '__proto__.polluted'), undefined);
  assert.equal(readJsonPath(data, 'data.missing'), undefined);
});

test('custom balance endpoint flags negative amounts and accepts numeric strings with symbols', async () => {
  const fetchImpl = mockFetch({ balance: '-¥0.06' });
  const r = await fetchCustomBalance('key', { url: 'https://api.example.test/balance' }, { fetchImpl });
  assert.equal(r.amount, -0.06);
  assert.ok(r.badges.some((b) => b.text === '欠费'));
  assert.equal(r.tone, 'negative');
});

test('normalizeAliyun produces account-level summary', () => {
  const r = normalizeAliyun({
    availableAmount: 100.5,
    availableCashAmount: 80,
    creditAmount: 20.5,
    mybankCreditAmount: 0,
    currency: 'CNY',
  });
  assert.equal(r.primary, '¥100.50');
  assert.equal(r.sub, '现金 ¥80.00 · 信控 ¥20.50');
  assert.equal(r.tone, 'normal');
  assert.ok(r.details.some((d) => d.label === '账户范围'));
});

test('DieQiYun relay uses /v1/usage and shows the wallet balance in RMB', async () => {
  const fetchImpl = mockFetch({
    balance: 5.22834627,
    remaining: 5.22834627,
    unit: 'USD',
    isValid: true,
    mode: 'unrestricted',
    planName: '钱包余额',
    usage: {
      today: { actual_cost: 0, cost: 0, requests: 0 },
      total: { actual_cost: 1.130921352, cost: 5.65460676, requests: 333 },
    },
  });
  const r = await fetchDieQiYun('sk-relay-test', { fetchImpl });
  assert.equal(r.amount, 5.22834627);
  assert.equal(r.currency, 'CNY');
  assert.equal(r.primary, '¥5.23');
  assert.equal(r.sub, '钱包余额 · 今日 ¥0.00');
  assert.equal(fetchImpl.calls[0].url, 'https://cfapi.dieqiyun.top/v1/usage');
  assert.equal(fetchImpl.calls[0].options.headers.Authorization, 'Bearer sk-relay-test');
  assert.ok(r.details.some((d) => d.label === '今日消费' && d.value === '¥0.00'));
});

test('DieQiYun relay rejects an inactive key payload', async () => {
  const fetchImpl = mockFetch({ isValid: false, balance: 0 });
  await assert.rejects(fetchDieQiYun('sk-relay-test', { fetchImpl }), (err) => err.code === 'unauthorized');
});

test('DieQiYun relay 401 becomes unauthorized', async () => {
  const fetchImpl = mockFetch({ code: 'INVALID_API_KEY', message: 'Invalid API key' }, 401);
  await assert.rejects(fetchDieQiYun('sk-relay-test', { fetchImpl }), (err) => err.code === 'unauthorized');
});

test('DieQiYun relay rejects a response without balance fields', async () => {
  const fetchImpl = mockFetch({ isValid: true, unit: 'USD' });
  await assert.rejects(fetchDieQiYun('sk-relay-test', { fetchImpl }), (err) => err.code === 'bad_response');
});
