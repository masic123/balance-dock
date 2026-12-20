'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAccounts, identify, publicAccount } = require('../src/main/accounts');

const SAMPLE = [
  'deepseek：sk-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'deepseek2：sk-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
  'kimi：sk-CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',
  'qwen：sk-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD  ',
  'minimax：sk-api-EEEEEEEEEEEEEEEEEEEEEEEEEEEEEE',
  '阿里云百炼：sk-ws-FFF.FFF',
  'tju：tk-GGGGGGGGGGGGGGGGGGGGGGGGGG',
  '',
  '————————————',
  '充值链接：',
  '',
  'deepseek / deepseek2：https://platform.deepseek.com/top_up',
  'kimi：https://platform.kimi.com/console/pay',
  'qwen / 阿里云百炼：https://billing-cost.console.aliyun.com/fortune/fund-management/recharge',
  'tju：无需充值（天津大学校内免费 Token 额度，按月发放）；申请 / 查用量：https://ai.tju.edu.cn',
].join('\r\n');

test('parses only key lines and ignores recharge section', () => {
  const records = parseAccounts(SAMPLE);
  assert.equal(records.length, 7);
  assert.deepEqual(
    records.map((r) => r.name),
    ['deepseek', 'deepseek2', 'kimi', 'qwen', 'minimax', '阿里云百炼', 'tju']
  );
  assert.ok(records.every((r) => !r.key.includes('http')));
  assert.equal(records[3].key, 'sk-DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD');
});

test('maps labels to providers, brands and display names', () => {
  const records = parseAccounts(SAMPLE);
  assert.deepEqual(
    records.map((r) => [r.provider, r.brand, r.displayName]),
    [
      ['deepseek', 'deepseek', 'DeepSeek'],
      ['deepseek', 'deepseek', 'DeepSeek 2'],
      ['kimi', 'kimi', 'Kimi'],
      ['aliyun', 'qwen', '通义千问'],
      ['minimax', 'minimax', 'MiniMax'],
      ['aliyun', 'bailian', '阿里云百炼'],
      ['tju', 'tju', '天大智算'],
    ]
  );
  assert.equal(records[3].rechargeUrl, records[5].rechargeUrl);
  assert.equal(records[4].rechargeUrl, 'https://platform.minimax.cn/user-center/payment/balance');
});

test('publicAccount strips the secret', () => {
  const [first] = parseAccounts(SAMPLE);
  const pub = publicAccount(first);
  assert.equal(pub.key, undefined);
  assert.equal(pub.keyHint, '••••AAAA');
  assert.ok(!JSON.stringify(pub).includes(first.key));
});

test('identify is tolerant about DeepSeek numbering and unknown services', () => {
  assert.equal(identify('deepseek3').displayName, 'DeepSeek 3');
  assert.equal(identify('deepseek-1').displayName, 'DeepSeek');
  assert.equal(identify('my-proxy').platform, 'unknown');
  assert.equal(identify('Moonshot').platform, 'kimi');
  assert.equal(identify('qwen').platform, 'aliyun');
});

test('duplicate names get distinct ids', () => {
  const records = parseAccounts('kimi：sk-AAAAAAAAAAAA\nkimi：sk-BBBBBBBBBBBB');
  assert.equal(records.length, 2);
  assert.notEqual(records[0].id, records[1].id);
});

test('recognises 蝶祈云 relay labels and its console link', () => {
  for (const name of ['蝶祈云', 'dieqiyun', 'dieqi-relay']) {
    const info = identify(name);
    assert.equal(info.platform, 'dieqiyun');
    assert.equal(info.brand, 'dieqiyun');
    assert.equal(info.displayName, '蝶祈云');
    assert.equal(info.rechargeUrl, 'https://www.dieqiyun.top/keys');
  }
  const records = parseAccounts('蝶祈云：sk-1234567890abcdef');
  assert.equal(records.length, 1);
  assert.equal(records[0].provider, 'dieqiyun');
  assert.equal(records[0].glyph, '蝶');
});
