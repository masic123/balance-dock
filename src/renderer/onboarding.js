'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const ui = {
    version: $('versionLabel'),
    heroTitle: $('heroTitle'),
    heroDesc: $('heroDesc'),
    vaultError: $('vaultError'),
    legacyBanner: $('legacyBanner'),
    legacySub: $('legacySub'),
    btnImportLegacy: $('btnImportLegacy'),
    message: $('message'),
    sourceMeta: $('sourceMeta'),
    activeSources: $('activeSources'),
    emptySources: $('emptySources'),
    providerGrid: $('providerGrid'),
    btnFinish: $('btnFinish'),
    modalBackdrop: $('modalBackdrop'),
    modalIcon: $('modalIcon'),
    modalTitle: $('modalTitle'),
    modalDesc: $('modalDesc'),
    modalBody: $('modalBody'),
    modalMsg: $('modalMsg'),
    btnModalClose: $('btnModalClose'),
    btnModalCancel: $('btnModalCancel'),
    btnModalSubmit: $('btnModalSubmit'),
    toast: $('toast'),
  };

  let state = null;
  let modalProvider = null;
  let modalBusy = false;
  let toastTimer = null;
  let messageTimer = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showToast(text, tone = 'success') {
    ui.toast.textContent = text;
    ui.toast.className = `toast is-visible${tone === 'error' ? ' is-error' : tone === 'success' ? ' is-success' : ''}`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toast.classList.remove('is-visible'), 3400);
  }

  function showMessage(text, tone = 'success') {
    ui.message.hidden = false;
    ui.message.textContent = text;
    ui.message.className = `onb-message${tone === 'error' ? ' is-error' : ''}`;
    if (messageTimer) clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      ui.message.hidden = true;
    }, 8000);
  }

  function typeLabel(acct) {
    switch (acct.status) {
      case 'ok':
      case 'stale':
        return acct.primary || '—';
      case 'error':
        return '查询失败';
      case 'unconfigured':
        return '待配置';
      case 'quota':
        return acct.primary || '校内免费';
      case 'loading':
        return '查询中…';
      default:
        return acct.primary || '暂不支持';
    }
  }

  function sourceSub(acct) {
    switch (acct.status) {
      case 'error':
        return (acct.error && acct.error.message) || '查询失败，请稍后重试';
      case 'unconfigured':
        return acct.sub || '需要配置阿里云 AccessKey';
      case 'loading':
        return '正在查询余额…';
      case 'ok':
      case 'stale':
      case 'quota':
      default:
        return acct.sub || '';
    }
  }

  function renderActiveSources(accounts) {
    ui.activeSources.replaceChildren();
    if (!accounts.length) {
      ui.emptySources.hidden = false;
      return;
    }
    ui.emptySources.hidden = true;
    for (const acct of accounts) {
      const row = el('div', 'source-row');
      const tile = el('span', `ptile theme-${acct.brand || acct.provider || 'unknown'}`, acct.glyph || '?');
      tile.setAttribute('aria-hidden', 'true');
      row.appendChild(tile);

      const copy = el('div', 'source-copy');
      const nameRow = el('div', 'source-name-row');
      nameRow.appendChild(el('span', 'source-name', acct.displayName || acct.name || '未知来源'));
      for (const badge of acct.badges || []) {
        if (badge && badge.text) {
          const cls = badge.tone === 'danger' ? 'badge danger' : badge.tone === 'warn' ? 'badge warn' : 'badge';
          nameRow.appendChild(el('span', cls, badge.text));
        }
      }
      copy.appendChild(nameRow);
      copy.appendChild(el('div', 'source-sub', sourceSub(acct)));
      row.appendChild(copy);

      let valueClass = 'source-value';
      if (acct.status === 'error') valueClass += ' is-danger';
      else if (acct.status === 'unconfigured' || acct.status === 'quota' || acct.status === 'unsupported' || acct.status === 'loading') valueClass += ' is-muted';
      else if (acct.amount < 0 || acct.tone === 'negative') valueClass += ' is-negative';
      row.appendChild(el('span', valueClass, typeLabel(acct)));

      const remove = el('button', 'remove-btn', '移除');
      remove.type = 'button';
      remove.dataset.provider = acct.provider;
      remove.dataset.name = acct.displayName || acct.provider;
      remove.setAttribute('aria-label', `移除 ${acct.displayName || acct.provider}`);
      row.appendChild(remove);
      ui.activeSources.appendChild(row);
    }
  }

  function renderProviders(providers, accounts) {
    ui.providerGrid.replaceChildren();
    for (const provider of providers) {
      const acct = accounts.find((a) => a.provider === provider.id);
      const card = el('article', `provider-card${acct ? ' is-active' : ''}`);
      const head = el('div', 'pc-head');
      const tile = el('span', `ptile theme-${provider.brand || provider.id}`, provider.glyph || '?');
      tile.setAttribute('aria-hidden', 'true');
      head.appendChild(tile);
      const copy = el('div', 'pc-copy');
      copy.appendChild(el('div', 'pc-name', provider.name));
      copy.appendChild(el('div', 'pc-desc', provider.description));
      head.appendChild(copy);
      card.appendChild(head);

      const foot = el('div', 'pc-foot');
      const status = el('span', `pc-status${acct ? ' is-on' : ''}`);
      if (acct) {
        if (provider.id === 'aliyun') {
          status.textContent = state.aliyun && state.aliyun.configured ? 'AccessKey 已配置' : '已添加 · 待配置 AccessKey';
        } else {
          status.textContent = `已添加 · ${acct.keyCount || 1} 个 Key`;
        }
      } else {
        status.textContent = provider.id === 'aliyun' ? '需要 AccessKey' : '未添加';
      }
      foot.appendChild(status);

      const button = el('button', `btn btn-small ${acct ? 'btn-ghost' : 'btn-primary'}`);
      button.type = 'button';
      button.dataset.addProvider = provider.id;
      button.textContent = acct
        ? provider.id === 'aliyun'
          ? '更新 AccessKey'
          : '再添加 Key'
        : provider.id === 'aliyun'
          ? '配置 AccessKey'
          : '添加';
      foot.appendChild(button);
      card.appendChild(foot);
      ui.providerGrid.appendChild(card);
    }
  }

  function render() {
    if (!state) return;
    const firstRun = state.mode === 'first-run';
    ui.version.textContent = `v${state.appVersion || ''}`;
    ui.heroTitle.textContent = firstRun ? '把账户余额放到桌面上' : '管理你的余额来源';
    ui.heroDesc.textContent = firstRun
      ? '选择你要显示的来源，填入自己的 Key。余额坞会自动查询余额，所有凭据只保存在这台电脑。'
      : '在这里添加、更新或移除余额来源。保存的 Key 会用 Windows DPAPI 加密，界面只显示末尾 4 位。';
    ui.btnFinish.textContent = firstRun ? '完成，显示余额坞' : '完成，返回余额坞';

    const vaultError = state.vault && state.vault.error;
    ui.vaultError.hidden = !vaultError;
    if (vaultError) ui.vaultError.textContent = vaultError;

    const legacy = state.legacy || {};
    const showLegacy = !vaultError && legacy.importableCount > 0;
    ui.legacyBanner.hidden = !showLegacy;
    if (showLegacy) {
      ui.legacySub.textContent = `发现 ${legacy.importableCount} 个可导入的 Key（共 ${legacy.count || 0} 个，已存在或不支持的会跳过）。原 api.txt 不会被修改。`;
    }

    const accounts = state.accounts || [];
    ui.sourceMeta.textContent = accounts.length ? `${accounts.length} 个来源` : '';
    renderActiveSources(accounts);
    renderProviders(state.providers || [], accounts);

    ui.btnFinish.disabled = accounts.length === 0;
  }

  // ───────────────────────────── Modal ─────────────────────────────

  function clearModalMessage() {
    ui.modalMsg.hidden = true;
    ui.modalMsg.textContent = '';
    ui.modalMsg.className = 'modal-msg';
  }

  function showModalMessage(text, tone = 'error') {
    ui.modalMsg.hidden = false;
    ui.modalMsg.textContent = text;
    ui.modalMsg.className = `modal-msg is-${tone}`;
  }

  function makeField(labelText, id, type, placeholder, inputmode) {
    const label = el('label', 'field');
    label.appendChild(el('span', 'field-label', labelText));
    const input = document.createElement('input');
    input.id = id;
    input.type = type;
    input.placeholder = placeholder || '';
    input.autocomplete = 'off';
    input.spellcheck = false;
    if (inputmode) input.inputMode = inputmode;
    label.appendChild(input);
    return label;
  }

  function makeConsoleRow(provider) {
    const help = el('div', 'field-help');
    const link = el('button', 'link-btn');
    link.type = 'button';
    link.dataset.console = provider.id;
    link.textContent = provider.id === 'aliyun' ? '打开 RAM 控制台' : '打开平台控制台';
    help.appendChild(link);
    help.appendChild(document.createTextNode(provider.id === 'aliyun' ? '，在「用户」中创建只读 RAM 用户并创建 AccessKey。' : ' 创建 API Key 后复制回来。'));
    return help;
  }

  function openModal(providerId) {
    const provider = (state.providers || []).find((p) => p.id === providerId);
    if (!provider) return;
    modalProvider = provider;
    modalBusy = false;
    ui.modalIcon.className = `ptile theme-${provider.brand || provider.id}`;
    ui.modalIcon.textContent = provider.glyph || '?';
    ui.modalTitle.textContent = provider.mode === 'aliyun' ? '配置阿里云 AccessKey' : `添加 ${provider.name}`;
    ui.modalDesc.textContent =
      provider.mode === 'aliyun'
        ? '用它查询阿里云账户级余额（通义千问 / 百炼共用）。建议使用只读 AccessKey，不要使用主账号的高权限 AccessKey。'
        : '粘贴你的 API Key。我们会立刻调用一次只读余额接口来验证，通过后才会加密保存。';
    ui.modalBody.replaceChildren();
    clearModalMessage();
    ui.btnModalSubmit.disabled = false;
    ui.btnModalSubmit.textContent = provider.mode === 'aliyun' ? '验证并保存' : '测试并添加';

    if (provider.mode === 'aliyun') {
      ui.modalBody.appendChild(makeField('AccessKey ID', 'modalAkId', 'text', 'LTAI…'));
      ui.modalBody.appendChild(makeField('AccessKey Secret', 'modalAkSecret', 'password', '填写 AccessKey Secret'));
      const help = el('div', 'field-help');
      const l1 = el('button', 'link-btn');
      l1.type = 'button';
      l1.dataset.console = 'aliyun';
      l1.textContent = '打开 RAM 控制台';
      help.appendChild(l1);
      help.appendChild(document.createTextNode(' · '));
      const l2 = el('button', 'link-btn');
      l2.type = 'button';
      l2.dataset.console = 'aliyun-help';
      l2.textContent = '如何创建 AccessKey？';
      help.appendChild(l2);
      ui.modalBody.appendChild(help);
      const tip = el('div', 'field-help');
      tip.innerHTML = '<strong>推荐：</strong>在 RAM 中新建一个只读用户，仅授予 <code>bss:DescribeAcccount</code> 权限，再使用该用户的 AccessKey。';
      ui.modalBody.appendChild(tip);
    } else {
      const input = makeField('API Key', 'modalKey', 'password', provider.placeholder || 'sk-…');
      ui.modalBody.appendChild(input);
      if (provider.id === 'dieqiyun') {
        ui.modalBody.appendChild(
          el('div', 'field-help', '同一中转站账号下的多个 Key 共用一份钱包余额；添加任意一个活跃 Key 即可，余额坞只按账户显示一次。')
        );
      }
      ui.modalBody.appendChild(makeConsoleRow(provider));
    }

    ui.modalBackdrop.hidden = false;
    requestAnimationFrame(() => {
      const firstInput = ui.modalBody.querySelector('input');
      if (firstInput) firstInput.focus({ preventScroll: true });
    });
  }

  function closeModal(force = false) {
    if (modalBusy && !force) return;
    ui.modalBackdrop.hidden = true;
    modalProvider = null;
    modalBusy = false;
    ui.modalBody.replaceChildren();
    clearModalMessage();
  }

  async function submitModal(event) {
    if (event) event.preventDefault();
    if (!modalProvider || modalBusy) return;
    const provider = modalProvider;
    let payload;
    if (provider.mode === 'aliyun') {
      const idInput = $('modalAkId');
      const secretInput = $('modalAkSecret');
      const accessKeyId = idInput ? idInput.value.trim() : '';
      const accessKeySecret = secretInput ? secretInput.value.trim() : '';
      if (!accessKeyId || !accessKeySecret) {
        showModalMessage('请填写完整的 AccessKey ID 和 AccessKey Secret');
        if (!accessKeyId && idInput) idInput.focus();
        else if (secretInput) secretInput.focus();
        return;
      }
      payload = { accessKeyId, accessKeySecret };
    } else {
      const input = $('modalKey');
      const secret = input ? input.value.trim() : '';
      if (!secret) {
        showModalMessage('请粘贴 API Key');
        if (input) input.focus();
        return;
      }
      payload = { provider: provider.id, secret };
    }

    modalBusy = true;
    ui.btnModalSubmit.disabled = true;
    ui.btnModalSubmit.textContent = '验证中…';
    clearModalMessage();
    try {
      const res =
        provider.mode === 'aliyun'
          ? await window.onboarding.addAliyun(payload)
          : await window.onboarding.addKey(payload);
      if (res && res.ok) {
        if (res.state) state = res.state;
        closeModal(true);
        render();
        showToast(
          provider.mode === 'aliyun'
            ? 'AccessKey 验证成功，阿里云余额已启用'
            : `${provider.name} 已添加${res.primary ? ` · 当前余额 ${res.primary}` : ''}`,
          'success'
        );
      } else {
        modalBusy = false;
        ui.btnModalSubmit.disabled = false;
        ui.btnModalSubmit.textContent = provider.mode === 'aliyun' ? '验证并保存' : '测试并添加';
        showModalMessage((res && res.message) || '验证失败，请检查后重试');
      }
    } catch {
      modalBusy = false;
      ui.btnModalSubmit.disabled = false;
      ui.btnModalSubmit.textContent = provider.mode === 'aliyun' ? '验证并保存' : '测试并添加';
      showModalMessage('与主进程通信失败，请重试');
    }
  }

  // ───────────────────────────── Actions ─────────────────────────────

  async function removeSource(provider, displayName) {
    const ok = window.confirm(
      `从余额坞移除「${displayName}」？\n\n这会删除该来源在本机保险库中保存的所有 Key${provider === 'aliyun' ? '以及阿里云 AccessKey' : ''}，之后需要重新添加。`
    );
    if (!ok) return;
    try {
      const res = await window.onboarding.removeSource(provider);
      if (res && res.ok) {
        if (res.state) state = res.state;
        render();
        showToast(`已移除 ${displayName}`, 'success');
      } else {
        showMessage((res && res.message) || '移除失败', 'error');
      }
    } catch {
      showMessage('移除失败，请稍后重试', 'error');
    }
  }

  async function importLegacy() {
    ui.btnImportLegacy.disabled = true;
    ui.btnImportLegacy.textContent = '导入中…';
    try {
      const res = await window.onboarding.importLegacy();
      if (res && res.state) state = res.state;
      render();
      if (res && res.ok) showMessage(res.message || '导入完成', 'success');
      else showMessage((res && res.message) || '导入失败', 'error');
    } catch {
      render();
      showMessage('导入失败，请稍后重试', 'error');
    }
  }

  async function finish() {
    if (!state || !(state.accounts || []).length) {
      showToast('请先添加至少一个余额来源', 'error');
      return;
    }
    ui.btnFinish.disabled = true;
    try {
      await window.onboarding.finish();
    } catch {
      ui.btnFinish.disabled = false;
      showToast('无法返回余额坞，请重试', 'error');
    }
  }

  function bindEvents() {
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const addBtn = target.closest('[data-add-provider]');
      if (addBtn) {
        openModal(addBtn.dataset.addProvider);
        return;
      }
      const removeBtn = target.closest('.remove-btn');
      if (removeBtn && !removeBtn.disabled) {
        removeBtn.disabled = true;
        removeSource(removeBtn.dataset.provider, removeBtn.dataset.name);
        return;
      }
      const consoleBtn = target.closest('[data-console]');
      if (consoleBtn) {
        window.onboarding.openConsole(consoleBtn.dataset.console).then((ok) => {
          if (!ok) showToast('无法打开浏览器页面', 'error');
        });
      }
      if (target === ui.modalBackdrop) closeModal();
    });

    ui.btnModalClose.addEventListener('click', () => closeModal());
    ui.btnModalCancel.addEventListener('click', () => closeModal());
    ui.btnModalSubmit.addEventListener('click', (event) => submitModal(event));
    ui.btnImportLegacy.addEventListener('click', importLegacy);
    ui.btnFinish.addEventListener('click', finish);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !ui.modalBackdrop.hidden) {
        event.preventDefault();
        closeModal();
      }
      if (event.key === 'Enter' && !ui.modalBackdrop.hidden) {
        const target = event.target;
        if (target && target.tagName === 'INPUT') {
          event.preventDefault();
          submitModal(event);
        }
      }
    });
  }

  async function boot() {
    bindEvents();
    window.onboarding.onState((next) => {
      if (!next) return;
      state = next;
      render();
    });
    try {
      state = await window.onboarding.getState();
      render();
    } catch {
      showMessage('无法读取配置状态，请重启余额坞', 'error');
    }
  }

  boot();
})();
