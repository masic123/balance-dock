'use strict';

(() => {
  const $ = (id) => document.getElementById(id);

  const els = {
    card: $('card'),
    mainView: $('mainView'),
    settingsView: $('settingsView'),

    hero: $('hero'),
    heroAmount: $('heroAmount'),
    heroPlatforms: $('heroPlatforms'),
    heroCount: $('heroCount'),
    syncPill: $('syncPill'),
    syncText: $('syncText'),

    accounts: $('accounts'),
    emptyState: $('emptyState'),
    emptyDesc: $('emptyDesc'),
    btnEmptyChoose: $('btnEmptyChoose'),
    btnEmptyRefresh: $('btnEmptyRefresh'),

    statusbar: $('statusbar'),
    updateInfo: $('updateInfo'),
    updateText: $('updateText'),
    autoText: $('autoText'),
    btnRefresh: $('btnRefresh'),
    refreshText: $('refreshLabel'),

    btnSettings: $('btnSettings'),
    btnMinimize: $('btnMinimize'),
    btnClose: $('btnClose'),

    btnBack: $('btnBack'),
    apiFileMeta: $('apiFileMeta'),
    fileCard: $('fileCard'),
    apiFilePath: $('apiFilePath'),
    apiFileSub: $('apiFileSub'),
    btnChooseFile: $('btnChooseFile'),
    refreshHint: $('refreshHint'),
    refreshSegmented: $('refreshSegmented'),

    aliyunGroup: $('aliyunGroup'),
    aliyunBadge: $('aliyunBadge'),
    aliyunConfigured: $('aliyunConfigured'),
    aliyunMaskedId: $('aliyunMaskedId'),
    btnAliyunChange: $('btnAliyunChange'),
    btnAliyunClear: $('btnAliyunClear'),
    aliyunForm: $('aliyunForm'),
    akId: $('akId'),
    akSecret: $('akSecret'),
    btnAliyunSave: $('btnAliyunSave'),
    btnAliyunSaveLabel: $('btnAliyunSaveLabel'),
    btnAliyunLink: $('btnAliyunLink'),
    aliyunMsg: $('aliyunMsg'),
    appVersionLabel: $('appVersionLabel'),

    optAlwaysOnTop: $('optAlwaysOnTop'),
    optAutoStart: $('optAutoStart'),

    toast: $('toast'),
  };

  let currentState = null;
  let currentView = 'main';
  let aliyunEditing = false;
  let toastTimer = null;
  let lastReportedHeight = 0;

  // ───────────────────────────── Small helpers ─────────────────────────────

  function svgIcon(name, className = 'icon') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', className);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.appendChild(use);
    return svg;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function refreshLabel(sec) {
    if (sec === 60) return '1 分钟';
    if (sec === 300) return '5 分钟';
    if (sec === 900) return '15 分钟';
    if (sec === 1800) return '30 分钟';
    return `${Math.round(Number(sec) / 60)} 分钟`;
  }

  function keySourceLabel(file) {
    const keys = Number(file.count) || 0;
    const sources = Number(file.sourceCount) || 0;
    return sources > 0 ? `${keys} 个密钥 · ${sources} 个来源` : `${keys} 个密钥`;
  }

  function formatClock(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    ) {
      return `${hh}:${mm}`;
    }
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
  }

  function showToast(text, tone = 'info', duration = 2600) {
    els.toast.textContent = text;
    els.toast.className = `toast is-visible${tone === 'error' ? ' is-error' : tone === 'success' ? ' is-success' : ''}`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, duration);
  }

  // ───────────────────────────── Main view ─────────────────────────────

  function badgeNode(badge) {
    return el('span', `badge badge-${badge.tone || 'info'}`, badge.text);
  }

  function rowBadges(acct) {
    const badges = [];
    for (const b of acct.badges || []) {
      if (b && b.text) badges.push({ text: String(b.text), tone: String(b.tone || 'info') });
    }
    if (acct.status === 'stale') badges.push({ text: '旧数据', tone: 'warn' });
    return badges;
  }

  function rowSubText(acct) {
    switch (acct.status) {
      case 'ok':
      case 'stale':
      case 'quota':
      case 'unsupported':
        return acct.sub || '';
      case 'error':
        return (acct.error && acct.error.message) || '查询失败，请稍后重试';
      case 'unconfigured':
        return acct.sub || '需配置阿里云 AccessKey';
      case 'loading':
      default:
        return '正在查询…';
    }
  }

  function buildTooltip(acct) {
    const lines = [];
    if (acct.keyCount > 1) {
      lines.push(`${acct.displayName} · ${acct.keyCount} 个 Key 已合并`);
      if (acct.keyHints && acct.keyHints.length) lines.push(`Key：${acct.keyHints.join(' · ')}`);
    } else {
      lines.push(`${acct.displayName}（${acct.name}）${acct.keyHint ? ` · ${acct.keyHint}` : ''}`);
    }
    if (acct.status === 'ok' || acct.status === 'stale') {
      lines.push(`可用余额：${acct.primary}`);
      for (const d of acct.details || []) {
        if (d && d.label && d.value && d.label !== '可用余额' && d.label !== '可用额度') {
          lines.push(`${d.label}：${d.value}`);
        }
      }
      if (acct.updatedAt) lines.push(`更新于 ${formatClock(new Date(acct.updatedAt).getTime())}`);
      if (acct.status === 'stale' && acct.error) lines.push(`刷新失败：${acct.error.message}`);
      if (acct.rechargeUrl) lines.push('点击右侧 ↗ 打开充值页面');
    } else if (acct.status === 'error') {
      lines.push(`错误：${(acct.error && acct.error.message) || '未知错误'}`);
      if (acct.error && acct.error.hint) lines.push(acct.error.hint);
      lines.push('点击此行重试');
      if (acct.rechargeUrl) lines.push('点击右侧 ↗ 打开充值页面');
    } else if (acct.status === 'unconfigured') {
      lines.push('需要配置阿里云 AccessKey');
      lines.push('点击此行打开设置');
    } else if (acct.status === 'quota' || acct.status === 'unsupported') {
      lines.push(acct.primary || '');
      if (acct.sub) lines.push(acct.sub);
      for (const d of acct.details || []) {
        if (d && d.label && d.value) lines.push(`${d.label}：${d.value}`);
      }
    } else {
      lines.push('正在查询余额…');
    }
    return lines.filter(Boolean).join('\n');
  }

  function createRow(acct) {
    const row = el('article', `account-row theme-${acct.brand || 'unknown'} status-${acct.status}`);
    row.setAttribute('role', 'listitem');
    row.dataset.id = acct.id;
    row.title = buildTooltip(acct);

    const clickable = acct.status === 'unconfigured' || acct.status === 'error';
    let hit;
    if (clickable) {
      hit = el('button', 'row-hit');
      hit.type = 'button';
    } else {
      hit = el('div', 'row-hit');
    }

    // Brand tile
    const tile = el('span', 'tile');
    tile.setAttribute('aria-hidden', 'true');
    tile.appendChild(el('span', '', acct.glyph || '?'));
    hit.appendChild(tile);

    // Name + detail line
    const copy = el('div', 'acct-copy');
    const top = el('div', 'acct-top');
    top.appendChild(el('span', 'acct-name', acct.displayName || acct.name || '未知账户'));
    for (const badge of rowBadges(acct)) top.appendChild(badgeNode(badge));
    copy.appendChild(top);
    copy.appendChild(el('div', 'acct-sub', rowSubText(acct)));
    hit.appendChild(copy);

    // Value
    const valueWrap = el('span', 'acct-value');
    if (acct.status === 'ok' || acct.status === 'stale') {
      const negative = acct.tone === 'negative' || Number(acct.amount) < 0;
      let cls = 'amount';
      if (negative) cls += ' tone-negative';
      if (acct.status === 'stale') cls += ' is-stale';
      valueWrap.appendChild(el('span', cls, acct.primary || '—'));
    } else if (acct.status === 'loading') {
      const sk = el('span', 'skeleton');
      sk.setAttribute('aria-label', '查询中');
      valueWrap.appendChild(sk);
    } else if (acct.status === 'error') {
      valueWrap.appendChild(el('span', 'status-word tone-danger', '查询失败'));
    } else if (acct.status === 'unconfigured') {
      valueWrap.appendChild(el('span', 'status-word tone-muted', acct.primary || '待配置'));
    } else if (acct.status === 'quota') {
      valueWrap.appendChild(el('span', 'status-word tone-info', acct.primary || '校内免费'));
    } else {
      valueWrap.appendChild(el('span', 'status-word tone-muted', acct.primary || '暂不支持'));
    }
    hit.appendChild(valueWrap);

    if (clickable) {
      if (acct.status === 'unconfigured') {
        hit.setAttribute('aria-label', `${acct.displayName}，待配置，打开阿里云余额设置`);
        hit.addEventListener('click', () => openSettings(true));
      } else {
        hit.setAttribute('aria-label', `${acct.displayName} 查询失败，点击重试`);
        hit.addEventListener('click', () => refreshBalances());
      }
    }
    row.appendChild(hit);

    // Trailing action
    const canOpenLink =
      acct.rechargeUrl && acct.status !== 'loading' && acct.status !== 'unconfigured';
    if (canOpenLink) {
      const action = el('button', 'row-action');
      action.type = 'button';
      const label = acct.status === 'quota' ? '打开天津大学智能体广场' : acct.linkLabel || '打开充值页面';
      action.title = label;
      action.setAttribute('aria-label', label);
      action.appendChild(svgIcon('external'));
      action.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        window.dock.openRecharge(acct.id).then((ok) => {
          if (!ok) showToast('无法打开浏览器，请检查默认浏览器设置', 'error');
        });
      });
      row.appendChild(action);
    } else if (acct.status === 'unconfigured') {
      const action = el('button', 'row-action');
      action.type = 'button';
      action.title = '配置阿里云 AccessKey';
      action.setAttribute('aria-label', '配置阿里云 AccessKey');
      action.appendChild(svgIcon('chevron'));
      action.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        openSettings(true);
      });
      row.appendChild(action);
    } else {
      const spacer = el('span', 'row-action-spacer');
      spacer.setAttribute('aria-hidden', 'true');
      row.appendChild(spacer);
    }

    return row;
  }

  function renderMain() {
    const s = currentState;
    if (!s) return;

    const hasAccounts = Array.isArray(s.accounts) && s.accounts.length > 0;
    els.hero.hidden = !hasAccounts;
    els.accounts.hidden = !hasAccounts;
    els.statusbar.hidden = !hasAccounts;
    els.emptyState.hidden = hasAccounts;

    if (!hasAccounts) {
      els.accounts.replaceChildren();
      const vaultErrorText = s.vault && s.vault.error;
      els.emptyDesc.textContent = vaultErrorText
        ? vaultErrorText
        : '添加一个 API 来源，余额会显示在这张透明卡片里。密钥只保存在本机。';
      return;
    }

    const errors = s.accounts.filter((a) => a.status === 'error');
    const stales = s.accounts.filter((a) => a.status === 'stale');
    const loading = s.accounts.some((a) => a.status === 'loading');

    // Sync pill
    let pillClass = 'sync-pill';
    let pillText = '已同步';
    if (s.refreshing || loading) {
      pillClass += ' is-syncing';
      pillText = '同步中';
    } else if (errors.length > 0) {
      pillClass += ' is-error';
      pillText = '部分失败';
    } else if (stales.length > 0) {
      pillClass += ' is-warn';
      pillText = '部分旧数据';
    }
    els.syncPill.className = pillClass;
    els.syncText.textContent = pillText;

    // Hero
    const summary = s.summary || {};
    const currencies = Array.isArray(summary.currencies) ? summary.currencies : [];
    const hasTotal = currencies.length > 0;
    els.heroAmount.replaceChildren();
    if (hasTotal) {
      const [primary, ...extras] = currencies;
      els.heroAmount.appendChild(el('span', 'hero-amount-main', primary.totalText));
      for (const extra of extras) {
        const node = el('span', 'hero-amount-extra', `+ ${extra.totalText}`);
        node.title = `${extra.currency} 余额单独合计，未折算为人民币`;
        els.heroAmount.appendChild(node);
      }
    } else {
      els.heroAmount.textContent = '—';
    }
    els.heroAmount.classList.toggle('is-empty', !hasTotal);
    els.heroAmount.setAttribute(
      'aria-label',
      hasTotal
        ? `平台可用余额 ${currencies.map((c) => c.totalText).join('，')}`
        : '暂无可查询的余额'
    );
    els.hero.setAttribute(
      'title',
      '按来源合并：同一来源的多个 Key 合并为一行，相同余额只计一次；阿里云余额为账户级。不同币种分别显示，不做汇率换算。'
    );

    const included = Array.isArray(summary.includedLabels) ? summary.includedLabels : [];
    const missing = Array.isArray(summary.missingLabels) ? summary.missingLabels : [];
    els.heroPlatforms.textContent = included.length > 0 ? included.join(' · ') : '等待账户同步';
    els.heroPlatforms.title = missing.length > 0 ? `尚未同步：${missing.join('、')}` : '已同步平台';
    els.heroCount.textContent =
      summary.totalPlatforms > 0 ? `${summary.readyPlatforms}/${summary.totalPlatforms} 平台` : '';

    // Rows
    const fragment = document.createDocumentFragment();
    for (const acct of s.accounts) fragment.appendChild(createRow(acct));
    els.accounts.replaceChildren(fragment);

    // Footer
    let infoClass = 'update-info';
    if (s.refreshing || loading) infoClass += ' is-syncing';
    else if (errors.length > 0) infoClass += ' is-error';
    else if (stales.length > 0) infoClass += ' is-warn';
    els.updateInfo.className = infoClass;

    if (s.refreshing || loading) {
      els.updateText.textContent = s.lastRefreshFinishedAt ? '正在刷新…' : '正在同步…';
    } else if (s.lastRefreshFinishedAt) {
      els.updateText.textContent = `更新于 ${formatClock(s.lastRefreshFinishedAt)}`;
    } else {
      els.updateText.textContent = '等待刷新';
    }

    const interval = s.settings ? s.settings.refreshSec : 300;
    els.autoText.textContent = `每 ${refreshLabel(interval)}自动刷新`;

    const busy = !!(s.refreshing || loading);
    els.btnRefresh.disabled = busy;
    els.btnRefresh.classList.toggle('is-spinning', busy);
    els.refreshText.textContent = busy ? '同步中' : '刷新';
  }

  // ───────────────────────────── Refresh / navigation ─────────────────────────────

  async function refreshBalances() {
    try {
      const res = await window.dock.refresh();
      if (res && res.state) {
        currentState = res.state;
        if (currentView === 'main') renderMain();
        else syncSettingsFromState();
      }
    } catch {
      showToast('刷新失败，请稍后重试', 'error');
    }
  }

  function clearAliyunInputs() {
    els.akId.value = '';
    els.akSecret.value = '';
  }

  function hideAliyunMessage() {
    els.aliyunMsg.hidden = true;
    els.aliyunMsg.textContent = '';
    els.aliyunMsg.className = 'form-msg';
  }

  function showAliyunMessage(text, tone) {
    els.aliyunMsg.hidden = false;
    els.aliyunMsg.textContent = text;
    els.aliyunMsg.className = `form-msg is-${tone || 'info'}`;
  }

  function openSettings(focusAliyun = false) {
    if (!currentState) return;
    currentView = 'settings';
    aliyunEditing = false;
    clearAliyunInputs();
    hideAliyunMessage();
    els.mainView.hidden = true;
    els.settingsView.hidden = false;
    syncSettingsFromState();

    if (focusAliyun) {
      requestAnimationFrame(() => {
        els.aliyunGroup.classList.remove('is-flash');
        void els.aliyunGroup.offsetWidth;
        els.aliyunGroup.classList.add('is-flash');
        if (!els.aliyunForm.hidden) els.akId.focus({ preventScroll: true });
        else els.btnAliyunChange.focus({ preventScroll: true });
      });
    } else {
      requestAnimationFrame(() => els.btnBack.focus({ preventScroll: true }));
    }
  }

  function showMain() {
    currentView = 'main';
    aliyunEditing = false;
    clearAliyunInputs();
    hideAliyunMessage();
    els.settingsView.hidden = true;
    els.mainView.hidden = false;
    renderMain();
  }

  // ───────────────────────────── Settings view ─────────────────────────────

  function updateAliyunUi(s) {
    const al = (s && s.aliyun) || { configured: false };
    if (al.configured) {
      els.aliyunBadge.textContent = '已连接';
      els.aliyunBadge.className = 'mini-status is-on';
    } else if (al.error) {
      els.aliyunBadge.textContent = '需要重新填写';
      els.aliyunBadge.className = 'mini-status is-error';
    } else {
      els.aliyunBadge.textContent = '未配置';
      els.aliyunBadge.className = 'mini-status';
    }

    const showConfigured = !!al.configured && !aliyunEditing;
    els.aliyunConfigured.hidden = !showConfigured;
    els.aliyunForm.hidden = showConfigured;
    if (showConfigured) {
      els.aliyunMaskedId.textContent = al.maskedId || 'AccessKey 已加密保存';
    } else if (al.error && !al.configured) {
      showAliyunMessage(al.error, 'error');
    }
  }

  function syncSettingsFromState() {
    const s = currentState;
    if (!s || !s.settings) return;

    const vaultInfo = s.vault || {};
    const vaultMeta = keySourceLabel({ count: vaultInfo.count || 0, sourceCount: vaultInfo.sourceCount || 0 });
    if (vaultInfo.error) {
      els.apiFileMeta.textContent = '保险库错误';
      els.apiFilePath.textContent = '凭据保险库无法读取';
      els.apiFilePath.title = vaultInfo.error;
      els.apiFileSub.textContent = vaultInfo.error;
    } else {
      els.apiFileMeta.textContent = vaultMeta;
      els.apiFilePath.textContent = vaultInfo.sourceCount > 0 ? `已加密保存 · ${vaultInfo.sourceCount} 个来源` : '还没有保存的来源';
      els.apiFilePath.title = 'Windows DPAPI 加密 · 仅本机主进程可解密';
      els.apiFileSub.textContent = 'Windows DPAPI 加密 · 仅本机可解密';
    }
    els.fileCard.classList.toggle('has-error', !!vaultInfo.error);

    for (const btn of els.refreshSegmented.querySelectorAll('button[data-refresh]')) {
      const active = Number(btn.dataset.refresh) === s.settings.refreshSec;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    els.refreshHint.textContent = `每 ${refreshLabel(s.settings.refreshSec)}`;

    els.optAlwaysOnTop.checked = !!s.settings.alwaysOnTop;
    els.optAutoStart.checked = !!s.settings.launchAtLogin;
    els.appVersionLabel.textContent = s.appVersion ? `v${s.appVersion}` : '';

    updateAliyunUi(s);
  }

  async function openSourceManager() {
    try {
      await window.dock.openOnboarding();
    } catch {
      showToast('无法打开来源管理窗口，请稍后重试', 'error');
    }
  }

  async function applySettingsPatch(patch) {
    try {
      const res = await window.dock.updateSettings(patch);
      if (res && res.state) currentState = res.state;
      if (!res || !res.ok) {
        showToast((res && res.message) || '设置保存失败，请稍后重试', 'error');
        syncSettingsFromState();
        return false;
      }
      syncSettingsFromState();
      return true;
    } catch {
      showToast('设置保存失败，请稍后重试', 'error');
      syncSettingsFromState();
      return false;
    }
  }

  async function saveAliyunCredentials(event) {
    if (event) event.preventDefault();
    if (els.btnAliyunSave.disabled) return;

    const accessKeyId = els.akId.value.trim();
    const accessKeySecret = els.akSecret.value.trim();
    if (!accessKeyId || !accessKeySecret) {
      showAliyunMessage('请填写完整的 AccessKey ID 和 AccessKey Secret', 'error');
      (accessKeyId ? els.akSecret : els.akId).focus({ preventScroll: true });
      return;
    }

    hideAliyunMessage();
    els.btnAliyunSave.disabled = true;
    els.btnAliyunSaveLabel.textContent = '验证中…';
    try {
      const res = await window.dock.saveAliyun({ accessKeyId, accessKeySecret });
      if (res && res.ok) {
        currentState = res.state || currentState;
        aliyunEditing = false;
        clearAliyunInputs();
        hideAliyunMessage();
        syncSettingsFromState();
        showToast('AccessKey 验证成功，已加密保存', 'success');
      } else {
        showAliyunMessage((res && res.message) || '验证失败，请检查 AccessKey', 'error');
      }
    } catch {
      showAliyunMessage('与主进程通信失败，请稍后重试', 'error');
    } finally {
      els.btnAliyunSave.disabled = false;
      els.btnAliyunSaveLabel.textContent = '保存并验证';
    }
  }

  async function clearAliyunCredentials() {
    if (els.btnAliyunClear.disabled) return;
    els.btnAliyunClear.disabled = true;
    try {
      const res = await window.dock.clearAliyun();
      if (res && res.ok) {
        currentState = res.state || currentState;
        aliyunEditing = false;
        clearAliyunInputs();
        hideAliyunMessage();
        syncSettingsFromState();
        showToast('已清除阿里云 AccessKey', 'success');
      } else {
        showToast((res && res.message) || '清除凭据失败', 'error');
      }
    } catch {
      showToast('清除凭据失败，请稍后重试', 'error');
    } finally {
      els.btnAliyunClear.disabled = false;
    }
  }

  // ───────────────────────────── Events ─────────────────────────────

  function wireEvents() {
    els.btnSettings.addEventListener('click', () => openSettings(false));
    els.btnMinimize.addEventListener('click', () => window.dock.hide());
    els.btnClose.addEventListener('click', () => window.dock.close());
    els.btnRefresh.addEventListener('click', () => refreshBalances());
    els.btnEmptyChoose.addEventListener('click', () => openSourceManager());
    els.btnEmptyRefresh.addEventListener('click', () => openSourceManager());

    els.btnBack.addEventListener('click', () => showMain());
    els.btnChooseFile.addEventListener('click', () => openSourceManager());

    els.refreshSegmented.addEventListener('click', async (event) => {
      const btn = event.target.closest('button[data-refresh]');
      if (!btn) return;
      const value = Number(btn.dataset.refresh);
      if (!currentState || currentState.settings.refreshSec === value) return;
      const ok = await applySettingsPatch({ refreshSec: value });
      if (ok) showToast(`已设为每 ${refreshLabel(value)}自动刷新`, 'success', 1800);
    });

    els.optAlwaysOnTop.addEventListener('change', async () => {
      const wanted = els.optAlwaysOnTop.checked;
      const ok = await applySettingsPatch({ alwaysOnTop: wanted });
      if (ok) showToast(wanted ? '已开启：总在最前' : '已关闭：总在最前', 'success', 1700);
    });

    els.optAutoStart.addEventListener('change', async () => {
      const wanted = els.optAutoStart.checked;
      const ok = await applySettingsPatch({ launchAtLogin: wanted });
      if (ok) showToast(wanted ? '已开启开机自动启动' : '已关闭开机自动启动', 'success', 1900);
    });

    els.aliyunForm.addEventListener('submit', saveAliyunCredentials);
    els.btnAliyunClear.addEventListener('click', clearAliyunCredentials);
    els.btnAliyunLink.addEventListener('click', () => {
      window.dock.openDoc('aliyun-ak-help').then((ok) => {
        if (!ok) showToast('无法打开帮助页面', 'error');
      });
    });
    els.btnAliyunChange.addEventListener('click', () => {
      aliyunEditing = true;
      clearAliyunInputs();
      hideAliyunMessage();
      syncSettingsFromState();
      requestAnimationFrame(() => els.akId.focus({ preventScroll: true }));
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (currentView === 'settings') {
        event.preventDefault();
        showMain();
      } else {
        window.dock.hide();
      }
    });

    window.addEventListener('contextmenu', (event) => {
      if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
    });
  }

  // ───────────────────────────── Auto height / boot ─────────────────────────────

  function reportSize() {
    const height = Math.ceil(els.card.offsetHeight);
    if (Math.abs(height - lastReportedHeight) >= 1) {
      lastReportedHeight = height;
      window.dock.resize(height);
    }
  }

  function startResizeObserver() {
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        requestAnimationFrame(reportSize);
      });
      ro.observe(els.card);
    }
    requestAnimationFrame(reportSize);
  }

  async function boot() {
    wireEvents();
    startResizeObserver();

    window.dock.onState((next) => {
      if (!next) return;
      currentState = next;
      if (currentView === 'main') renderMain();
      else syncSettingsFromState();
    });

    window.dock.onNavigate((view) => {
      if (view === 'settings') openSettings(false);
      else showMain();
    });

    try {
      const initial = await window.dock.getState();
      currentState = initial;
      if (currentView === 'main') renderMain();
      else syncSettingsFromState();
      window.dock.ready();
    } catch {
      showToast('无法连接到余额服务，请重启余额坞', 'error', 6000);
    }
  }

  boot();
})();
