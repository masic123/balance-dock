'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatMoney, roundMoney } = require('../src/main/format');

test('formats CNY balances with two decimals and separators', () => {
  assert.equal(formatMoney(6.43), '¥6.43');
  assert.equal(formatMoney(8.76008), '¥8.76');
  assert.equal(formatMoney(1234.5), '¥1,234.50');
  assert.equal(formatMoney(0), '¥0.00');
});

test('keeps the sign in front of the currency symbol', () => {
  assert.equal(formatMoney(-0.06), '-¥0.06');
  assert.equal(formatMoney(-123.456), '-¥123.46');
});

test('small non-zero balances do not collapse to zero', () => {
  assert.equal(formatMoney(0.0032), '¥0.0032');
  assert.equal(formatMoney(-0.004), '-¥0.004');
  assert.equal(formatMoney(0.00002), '¥0.00');
});

test('supports USD and unknown currency codes', () => {
  assert.equal(formatMoney(2, 'USD'), '$2.00');
  assert.equal(formatMoney('3.5', 'EUR'), 'EUR 3.50');
  assert.equal(formatMoney('not-a-number'), '—');
});

test('roundMoney handles floating point noise', () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  assert.equal(roundMoney(14.300000000000001), 14.3);
});
