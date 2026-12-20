'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGroupedAccounts, computeSummary } = require('../src/main/groups');

function raw(over = {}) {
  const base = {
    id: 'deepseek',
    name: 'deepseek',
    displayName: 'DeepSeek',
    provider: 'deepseek',
    brand: 'deepseek',
    glyph: 'DS',
    kind: 'money',
    keyHint: '••••1111',
    rechargeUrl: 'https://platform.deepseek.com/top_up',
    linkLabel: '打开充值页面',
    status: 'ok',
    amount: 2.73,
    currency: 'CNY',
    primary: '¥2.73',
    tone: 'normal',
    sub: '充值 ¥2.73 · 赠金 ¥0.00',
    badges: [],
    details: [{ label: '可用余额', value: '¥2.73' }],
    warning: null,
    updatedAt: '2026-12-20T08:00:00.000Z',
  };
  return { ...base, ...over };
}

test('merges two DeepSeek keys with the same balance into one row without double counting', () => {
  const grouped = buildGroupedAccounts([
    raw({ id: 'deepseek', name: 'deepseek', keyHint: '••••7c74' }),
    raw({ id: 'deepseek2', name: 'deepseek2', keyHint: '••••1ece' }),
  ]);
  assert.equal(grouped.length, 1);
  const g = grouped[0];
  assert.equal(g.id, 'deepseek');
  assert.equal(g.displayName, 'DeepSeek');
  assert.equal(g.keyCount, 2);
  assert.deepEqual(g.keyHints, ['••••7c74', '••••1ece']);
  assert.equal(g.amount, 2.73);
  assert.equal(g.primary, '¥2.73');
  assert.equal(g.status, 'ok');
  assert.ok(g.badges.some((b) => b.text === '2 Key' && b.tone === 'info'));
  assert.deepEqual(g.currencyTotals, [{ currency: 'CNY', amount: 2.73, primary: '¥2.73' }]);
  assert.ok(!JSON.stringify(g).includes('sk-'));
});

test('sums distinct balances when two keys on one source really hold different money', () => {
  const grouped = buildGroupedAccounts([
    raw({ id: 'deepseek', amount: 2.5, primary: '¥2.50' }),
    raw({ id: 'deepseek2', amount: 3.5, primary: '¥3.50' }),
  ]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].amount, 6);
  assert.equal(grouped[0].primary, '¥6.00');
  assert.equal(grouped[0].currencyTotals.length, 1);
});

test('merges qwen and bailian into one Alibaba Cloud source', () => {
  const unconfigured = {
    status: 'unconfigured',
    primary: '待配置',
    tone: 'muted',
    sub: '需配置阿里云 AccessKey',
    badges: [],
    details: [],
    warning: null,
    updatedAt: null,
  };
  const grouped = buildGroupedAccounts([
    raw({ id: 'qwen', name: 'qwen', provider: 'aliyun', brand: 'qwen', displayName: '通义千问', keyHint: '••••ff71', ...unconfigured }),
    raw({ id: '阿里云百炼', name: '阿里云百炼', provider: 'aliyun', brand: 'bailian', displayName: '阿里云百炼', keyHint: '••••9Mfo', ...unconfigured }),
  ]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].id, 'aliyun');
  assert.equal(grouped[0].displayName, '阿里云');
  assert.equal(grouped[0].brand, 'aliyun');
  assert.equal(grouped[0].glyph, '云');
  assert.equal(grouped[0].status, 'unconfigured');
  assert.equal(grouped[0].keyCount, 2);
  assert.ok(grouped[0].badges.some((b) => b.text === '2 Key'));
});

test('configured Alibaba account-level balance is counted once across two keys', () => {
  const grouped = buildGroupedAccounts([
    raw({ id: 'qwen', name: 'qwen', provider: 'aliyun', keyHint: '••••ff71', amount: 100.5, primary: '¥100.50' }),
    raw({ id: '阿里云百炼', name: '阿里云百炼', provider: 'aliyun', keyHint: '••••9Mfo', amount: 100.5, primary: '¥100.50' }),
  ]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].amount, 100.5);
  assert.equal(grouped[0].primary, '¥100.50');
  assert.equal(grouped[0].currencyTotals.length, 1);
});

test('keeps 蝶祈云 relay as its own source in RMB', () => {
  const grouped = buildGroupedAccounts([
    raw({
      id: '蝶祈云',
      name: '蝶祈云',
      provider: 'dieqiyun',
      brand: 'dieqiyun',
      displayName: '蝶祈云',
      glyph: '蝶',
      keyHint: '••••785e',
      amount: 5.22834627,
      currency: 'CNY',
      primary: '¥5.23',
      sub: '钱包余额 · 今日 ¥0.00',
    }),
  ]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].displayName, '蝶祈云');
  assert.equal(grouped[0].brand, 'dieqiyun');
  assert.equal(grouped[0].glyph, '蝶');
  assert.equal(grouped[0].amount, 5.22834627);
  assert.equal(grouped[0].primary, '¥5.23');
  assert.equal(grouped[0].currencyTotals[0].currency, 'CNY');
});

test('groups output order and summary add the relay RMB balance into the CNY total', () => {
  const grouped = buildGroupedAccounts([
    raw({ id: 'deepseek', keyHint: '••••7c74' }),
    raw({ id: 'deepseek2', name: 'deepseek2', keyHint: '••••1ece' }),
    raw({ id: 'kimi', name: 'kimi', provider: 'kimi', brand: 'kimi', displayName: 'Kimi', keyHint: '••••z3S0', amount: 8.76, primary: '¥8.76', sub: '现金 ¥8.76 · 代金券 ¥0.00' }),
    raw({ id: 'qwen', name: 'qwen', provider: 'aliyun', brand: 'qwen', keyHint: '••••ff71', status: 'unconfigured', primary: '待配置' }),
    raw({ id: 'minimax', name: 'minimax', provider: 'minimax', brand: 'minimax', displayName: 'MiniMax', keyHint: '••••MgAY', amount: -0.06, currency: 'CNY', primary: '-¥0.06', tone: 'negative', sub: '现金 ¥0.00 · 欠费 ¥0.06' }),
    raw({ id: '阿里云百炼', name: '阿里云百炼', provider: 'aliyun', brand: 'bailian', keyHint: '••••9Mfo', status: 'unconfigured', primary: '待配置' }),
    raw({ id: 'tju', name: 'tju', provider: 'tju', brand: 'tju', displayName: '天大智算', glyph: '天', kind: 'quota', keyHint: '••••LUMM', status: 'quota', primary: '校内免费', amount: undefined, currency: undefined }),
    raw({ id: '蝶祈云', name: '蝶祈云', provider: 'dieqiyun', brand: 'dieqiyun', displayName: '蝶祈云', glyph: '蝶', keyHint: '••••785e', amount: 5.22834627, currency: 'CNY', primary: '¥5.23', sub: '钱包余额 · 今日 ¥0.00' }),
  ]);

  assert.deepEqual(grouped.map((g) => g.id), ['deepseek', 'kimi', 'aliyun', 'minimax', 'dieqiyun', 'tju']);
  assert.equal(grouped.length, 6);

  const summary = computeSummary(grouped);
  assert.equal(summary.currencies.length, 1);
  assert.equal(summary.currencies[0].currency, 'CNY');
  assert.ok(Math.abs(summary.currencies[0].amount - 11.43 - 5.22834627) < 1e-9);
  assert.equal(summary.currencies[0].totalText, '¥16.66');
  assert.equal(summary.totalText, '¥16.66');
  assert.equal(summary.extraCurrencies.length, 0);
  assert.deepEqual(summary.includedLabels, ['DeepSeek', 'Kimi', 'MiniMax', '蝶祈云']);
  assert.deepEqual(summary.missingLabels, ['阿里云']);
  assert.equal(summary.readyPlatforms, 4);
  assert.equal(summary.totalPlatforms, 5);
});

test('partial key failure keeps the good balance and flags the group', () => {
  const grouped = buildGroupedAccounts([
    raw({ id: 'deepseek', amount: 2.73, primary: '¥2.73' }),
    raw({ id: 'deepseek2', name: 'deepseek2', status: 'error', error: { message: '请求超时', hint: null, code: 'timeout' } }),
  ]);
  assert.equal(grouped[0].status, 'ok');
  assert.equal(grouped[0].amount, 2.73);
  assert.ok(grouped[0].badges.some((b) => b.text === '1 Key 失败'));
});

test('all-stale / all-error / loading aggregation', () => {
  const stale = raw({ id: 'kimi', name: 'kimi', provider: 'kimi', status: 'stale', amount: 8.76, primary: '¥8.76', error: { message: '网络连接失败', hint: null, code: 'network' } });
  const groupedStale = buildGroupedAccounts([stale]);
  assert.equal(groupedStale[0].status, 'stale');
  assert.equal(groupedStale[0].amount, 8.76);
  assert.equal(groupedStale[0].error.message, '网络连接失败');

  const groupedError = buildGroupedAccounts([
    raw({ id: 'deepseek', status: 'error', error: { message: 'API Key 无效或已过期', hint: '检查 Key', code: 'unauthorized' } }),
    raw({ id: 'deepseek2', name: 'deepseek2', status: 'error', error: { message: '请求超时', hint: null, code: 'timeout' } }),
  ]);
  assert.equal(groupedError[0].status, 'error');
  assert.equal(groupedError[0].error.message, 'API Key 无效或已过期');

  const groupedLoading = buildGroupedAccounts([raw({ id: 'deepseek', status: 'loading' })]);
  assert.deepEqual(groupedLoading[0].status, 'loading');
});

test('unknown services stay separate', () => {
  const grouped = buildGroupedAccounts([
    raw({ id: 'foo', name: 'foo', provider: 'unknown', brand: 'unknown', displayName: 'foo' }),
    raw({ id: 'bar', name: 'bar', provider: 'unknown', brand: 'unknown', displayName: 'bar' }),
  ]);
  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped.map((g) => g.id), ['unknown:foo', 'unknown:bar']);
});
