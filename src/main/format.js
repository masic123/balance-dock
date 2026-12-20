'use strict';

const SYMBOLS = { CNY: '¥', USD: '$', JPY: 'JP¥' };

/**
 * Format a money amount for the compact widget. Normal amounts use two
 * decimals; very small non-zero balances keep up to four decimals so they do
 * not misleadingly collapse to ¥0.00.
 */
function formatMoney(value, currency = 'CNY') {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, ''));
  if (!Number.isFinite(n)) return '—';

  const abs = Math.abs(n);
  const digits = abs > 0 && abs < 0.01 ? 4 : 2;
  const rounded = Number(abs.toFixed(digits));
  const formatter = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  });
  const formatted = formatter.format(rounded);
  const negative = n < 0 && rounded !== 0;
  const symbol = SYMBOLS[currency] || `${currency || ''} `;
  return `${negative ? '-' : ''}${symbol}${formatted}`;
}

/** Round a numeric total to cents for stable JSON/log output. */
function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

module.exports = { formatMoney, roundMoney, SYMBOLS };
