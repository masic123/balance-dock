'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSignedQuery, percentEncode, queryAccountBalance } = require('../src/main/aliyun');

test('percentEncode follows RFC 3986', () => {
  assert.equal(percentEncode('a b+c/d'), 'a%20b%2Bc%2Fd');
  assert.equal(percentEncode("!*'()"), '%21%2A%27%28%29');
  assert.equal(percentEncode('AZaz09-_.~'), 'AZaz09-_.~');
});

test('RPC signature is deterministic for fixed timestamp and nonce', () => {
  const params = {
    Action: 'QueryAccountBalance',
    Version: '2017-12-14',
    Format: 'JSON',
    AccessKeyId: 'LTAI5tFakeAccessKeyForTest',
    SignatureMethod: 'HMAC-SHA1',
    Timestamp: '2026-12-19T01:00:00Z',
    SignatureVersion: '1.0',
    SignatureNonce: '00000000-0000-4000-8000-000000000001',
  };
  const query = buildSignedQuery(params, 'fakeSecretForSignatureTestOnly');
  assert.equal(
    query,
    'AccessKeyId=LTAI5tFakeAccessKeyForTest&Action=QueryAccountBalance&Format=JSON&SignatureMethod=HMAC-SHA1&SignatureNonce=00000000-0000-4000-8000-000000000001&SignatureVersion=1.0&Timestamp=2026-12-19T01%3A00%3A00Z&Version=2017-12-14&Signature=SuPmkNazeJiGqCd%2BwUWWAH6dXnE%3D'
  );
});

test('queryAccountBalance signs the request and normalizes the response', async () => {
  let requested = null;
  const fetchImpl = async (url, options) => {
    requested = { url, options };
    return new Response(
      JSON.stringify({
        Code: '200',
        Message: 'success',
        Success: true,
        Data: {
          AvailableAmount: '102.35',
          AvailableCashAmount: '100.00',
          CreditAmount: '2.35',
          Currency: 'CNY',
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const r = await queryAccountBalance(
    { accessKeyId: 'LTAI5tFakeAccessKeyForTest', accessKeySecret: 'fakeSecretForSignatureTestOnly' },
    { fetchImpl, now: new Date('2026-12-19T01:00:00Z'), nonce: 'fixed-nonce' }
  );
  assert.equal(r.availableAmount, 102.35);
  assert.equal(r.availableCashAmount, 100);
  assert.equal(r.creditAmount, 2.35);
  assert.equal(r.currency, 'CNY');
  assert.ok(requested.url.startsWith('https://business.aliyuncs.com/?'));
  assert.ok(requested.url.includes('Action=QueryAccountBalance'));
  assert.ok(requested.url.includes('Signature='));
  assert.ok(requested.url.includes('Timestamp=2026-12-19T01%3A00%3A00Z'));
  assert.ok(!requested.url.includes('fakeSecretForSignatureTestOnly'));
  assert.equal(requested.options.headers.Authorization, undefined);
});

test('invalid AccessKey is mapped to a friendly error', async () => {
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        Code: 'InvalidAccessKeyId.NotFound',
        Message: 'Specified access key is not found.',
        RequestId: 'test-request-id',
      }),
      { status: 404, headers: { 'content-type': 'application/json' } }
    );
  await assert.rejects(
    queryAccountBalance(
      { accessKeyId: 'LTAI5tFakeAccessKeyForTest', accessKeySecret: 'fakeSecretForSignatureTestOnly' },
      { fetchImpl }
    ),
    (err) => err.code === 'aliyun_invalid_ak' && err.message === 'AccessKey ID 无效'
  );
});

test('missing permission is explained with its RAM hint', async () => {
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({ Code: 'NoPermission', Message: 'You are not authorized to perform this action.' }),
      { status: 400, headers: { 'content-type': 'application/json' } }
    );
  await assert.rejects(
    queryAccountBalance(
      { accessKeyId: 'LTAI5tFakeAccessKeyForTest', accessKeySecret: 'fakeSecretForSignatureTestOnly' },
      { fetchImpl }
    ),
    (err) => err.code === 'aliyun_no_permission' && /权限/.test(err.message)
  );
});

test('empty credentials are rejected locally', async () => {
  await assert.rejects(queryAccountBalance({ accessKeyId: '', accessKeySecret: '' }), /缺少阿里云 AccessKey/);
});
