'use strict';

const { formatMoney } = require('./format');

// One row per real source. Keys belonging to the same source are folded into
// that row (deepseek + deepseek2, qwen + 阿里云百炼, …).
const GROUP_META = {
  deepseek: { displayName: 'DeepSeek', brand: 'deepseek', glyph: 'DS' },
  kimi: { displayName: 'Kimi', brand: 'kimi', glyph: 'K' },
  minimax: { displayName: 'MiniMax', brand: 'minimax', glyph: 'M' },
  aliyun: { displayName: '阿里云', brand: 'aliyun', glyph: '云' },
  dieqiyun: { displayName: '蝶祈云', brand: 'dieqiyun', glyph: '蝶' },
  tju: { displayName: '天大智算', brand: 'tju', glyph: '天' },
};

const GROUP_ORDER = ['deepseek', 'kimi', 'aliyun', 'minimax', 'dieqiyun', 'tju'];

function cloneBadges(list) {
  return Array.isArray(list)
    ? list.filter((b) => b && b.text).map((b) => ({ text: String(b.text), tone: String(b.tone || 'info') }))
    : [];
}

function cloneDetails(list) {
  return Array.isArray(list)
    ? list.filter((d) => d && d.label && d.value).map((d) => ({ label: String(d.label), value: String(d.value) }))
    : [];
}

function folderBadge(keyCount) {
  return keyCount > 1 ? { text: `${keyCount} Key`, tone: 'info' } : null;
}

function aggregateViews(rawViews) {
  const keyCount = rawViews.length;
  const successes = rawViews.filter((v) => v.status === 'ok' || v.status === 'stale');

  if (successes.length > 0) {
    const okViews = rawViews.filter((v) => v.status === 'ok');
    const staleViews = rawViews.filter((v) => v.status === 'stale');
    const errorViews = rawViews.filter((v) => v.status === 'error');
    const status = okViews.length > 0 ? 'ok' : 'stale';
    const rep = okViews[0] || staleViews[0];

    // Account-level APIs return the same number for several keys of one
    // account (DeepSeek deepseek/deepseek2, 蝶祈云's many keys). Count each
    // distinct number once; if keys truly point to separate balances, add
    // those distinct balances together.
    const buckets = new Map();
    for (const view of successes) {
      const n = Number(view.amount);
      if (!Number.isFinite(n)) continue;
      const currency = view.currency || 'CNY';
      if (!buckets.has(currency)) buckets.set(currency, { amount: 0, seen: new Set() });
      const b = buckets.get(currency);
      const fingerprint = n.toFixed(6);
      if (!b.seen.has(fingerprint)) {
        b.seen.add(fingerprint);
        b.amount += n;
      }
    }

    let currencyTotals = [...buckets.entries()].map(([currency, b]) => ({
      currency,
      amount: b.amount,
      primary: formatMoney(b.amount, currency),
    }));
    if (currencyTotals.length === 0) {
      currencyTotals = [
        {
          currency: rep.currency || 'CNY',
          amount: Number(rep.amount),
          primary: rep.primary || formatMoney(rep.amount, rep.currency || 'CNY'),
        },
      ];
    }

    const repCurrency = rep.currency || 'CNY';
    const main = currencyTotals.find((t) => t.currency === repCurrency) || currencyTotals[0];
    const primary =
      currencyTotals.length === 1
        ? main.primary
        : currencyTotals.map((t) => t.primary).join(' / ');

    const badges = cloneBadges(rep.badges);
    if (keyCount > 1) badges.push(folderBadge(keyCount));
    if (staleViews.length > 0 && okViews.length > 0) badges.push({ text: '部分旧数据', tone: 'warn' });
    if (errorViews.length > 0) badges.push({ text: `${errorViews.length} Key 失败`, tone: 'warn' });

    return {
      status,
      amount: main.amount,
      currency: main.currency,
      currencyTotals,
      primary,
      tone: main.amount < 0 ? 'negative' : 'normal',
      sub: rep.sub || '',
      badges,
      details: cloneDetails(rep.details),
      warning: rep.warning || null,
      updatedAt: rep.updatedAt || null,
      ...(status === 'stale' ? { error: rep.error || null, failedAt: rep.failedAt || null } : {}),
    };
  }

  if (rawViews.some((v) => v.status === 'loading')) {
    return { status: 'loading' };
  }

  const errors = rawViews.filter((v) => v.status === 'error');
  if (errors.length > 0) {
    const err = errors[0].error || { message: '查询失败', hint: null, code: 'error' };
    return { status: 'error', error: err };
  }

  const staticView =
    rawViews.find((v) => ['unconfigured', 'quota', 'unsupported'].includes(v.status)) || rawViews[0];
  if (!staticView || !staticView.status) return { status: 'loading' };

  const badges = cloneBadges(staticView.badges);
  if (keyCount > 1) badges.push(folderBadge(keyCount));
  return {
    status: staticView.status,
    primary: staticView.primary,
    tone: staticView.tone || 'muted',
    sub: staticView.sub || '',
    badges,
    details: cloneDetails(staticView.details),
    warning: staticView.warning || null,
    updatedAt: staticView.updatedAt || null,
  };
}

/**
 * Fold per-key account views into per-source rows for the widget.
 * Raw views are never mutated; secrets are not part of the public views.
 */
function buildGroupedAccounts(rawViews) {
  const groups = new Map();
  for (const view of rawViews) {
    const provider = view.provider || 'unknown';
    const groupKey = provider === 'unknown' ? `unknown:${view.id}` : provider;
    if (!groups.has(groupKey)) groups.set(groupKey, { provider, views: [] });
    groups.get(groupKey).views.push(view);
  }

  const ordered = [...groups.entries()];
  ordered.sort(([ka, a], [kb, b]) => {
    const ia = GROUP_ORDER.indexOf(a.provider);
    const ib = GROUP_ORDER.indexOf(b.provider);
    const ra = ia === -1 ? 999 : ia;
    const rb = ib === -1 ? 999 : ib;
    if (ra !== rb) return ra - rb;
    return 0; // keep first-seen order for unknown providers
  });

  return ordered.map(([groupKey, group]) => {
    const views = group.views;
    const first = views[0];
    const meta =
      GROUP_META[group.provider] || {
        displayName: first.displayName,
        brand: first.brand,
        glyph: first.glyph,
      };
    const base = {
      id: group.provider === 'unknown' ? groupKey : group.provider,
      provider: group.provider,
      name: views.map((v) => v.name).join(' · '),
      displayName: meta.displayName || first.displayName,
      brand: meta.brand || first.brand,
      glyph: meta.glyph || first.glyph || '?',
      kind: first.kind,
      rechargeUrl: first.rechargeUrl || null,
      linkLabel: first.linkLabel || null,
      keyCount: views.length,
      keyHints: views.map((v) => v.keyHint).filter(Boolean),
      sourceNames: views.map((v) => v.name),
    };
    return { ...base, ...aggregateViews(views) };
  });
}

function computeSummary(groupedViews) {
  // groupedViews already contains exactly one row per source. Sum those rows
  // per currency; different currencies are kept separate (no FX conversion).
  const present = groupedViews.filter((a) => a.kind === 'money' && a.provider !== 'unknown');
  const totals = new Map();
  const includedLabels = [];
  const missingLabels = [];

  for (const group of present) {
    const good =
      (group.status === 'ok' || group.status === 'stale') &&
      Array.isArray(group.currencyTotals) &&
      group.currencyTotals.length > 0;
    if (!good) {
      missingLabels.push(group.displayName);
      continue;
    }
    includedLabels.push(group.displayName);
    for (const part of group.currencyTotals) {
      if (!Number.isFinite(part.amount)) continue;
      totals.set(part.currency, (totals.get(part.currency) || 0) + part.amount);
    }
  }

  const order = { CNY: 0, USD: 1, JPY: 2 };
  const currencies = [...totals.entries()]
    .map(([currency, amount]) => ({
      currency,
      amount,
      totalText: formatMoney(amount, currency),
    }))
    .sort((a, b) => (order[a.currency] ?? 9) - (order[b.currency] ?? 9));

  const primary = currencies[0] || null;
  const extraCurrencies = currencies.slice(1);
  return {
    currencies,
    total: primary ? primary.amount : null,
    currency: primary ? primary.currency : null,
    totalText: primary ? primary.totalText : null,
    extraCurrencies,
    includedLabels,
    missingLabels,
    readyPlatforms: includedLabels.length,
    totalPlatforms: present.length,
  };
}

module.exports = { GROUP_META, GROUP_ORDER, buildGroupedAccounts, aggregateViews, computeSummary };
