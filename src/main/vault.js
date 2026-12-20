'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VAULT_VERSION = 1;

/**
 * Encrypted credential vault for API keys.
 *
 * On disk only a DPAPI-encrypted blob (base64) is stored:
 *   { "version": 1, "encrypted": "<base64 ciphertext>" }
 * The decrypted JSON never touches disk: it only lives in the main process.
 */
class CredentialVault {
  constructor(dir, safeStorage) {
    this.dir = dir;
    this.safeStorage = safeStorage;
    this.file = path.join(dir, 'vault.json');
    this.data = { version: VAULT_VERSION, entries: [], customSources: [] };
    this.error = null;
    this.loaded = false;
  }

  static newId() {
    return `v_${crypto.randomUUID()}`;
  }

  async load() {
    this.loaded = true;
    this.error = null;
    if (!fs.existsSync(this.file)) {
      this.data = { version: VAULT_VERSION, entries: [], customSources: [] };
      return true;
    }
    try {
      const envelope = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!envelope || typeof envelope.encrypted !== 'string' || envelope.version !== VAULT_VERSION) {
        throw new Error('shape');
      }
      if (!(await this.safeStorage.isAsyncEncryptionAvailable())) {
        throw new Error('encryption unavailable');
      }
      const decryptedValue = await this.safeStorage.decryptStringAsync(
        Buffer.from(envelope.encrypted, 'base64')
      );
      const plain = typeof decryptedValue === 'string' ? decryptedValue : decryptedValue && decryptedValue.result;
      if (typeof plain !== 'string') throw new Error('decrypt');
      if (
        decryptedValue &&
        typeof decryptedValue === 'object' &&
        decryptedValue.shouldReEncrypt === true
      ) {
        // OS key rotation: transparently re-encrypt with the new key.
        const reEncrypted = await this.safeStorage.encryptStringAsync(plain);
        this.writeEnvelope(reEncrypted.toString('base64'));
      }
      const parsed = JSON.parse(plain);
      if (!parsed || parsed.version !== VAULT_VERSION || !Array.isArray(parsed.entries)) {
        throw new Error('payload');
      }
      const seen = new Set();
      const entries = [];
      for (const entry of parsed.entries) {
        if (
          !entry ||
          typeof entry.id !== 'string' ||
          typeof entry.provider !== 'string' ||
          typeof entry.secret !== 'string' ||
          !entry.secret ||
          seen.has(entry.id)
        ) {
          continue;
        }
        seen.add(entry.id);
        const clean = {
          id: entry.id,
          provider: entry.provider,
          label: typeof entry.label === 'string' ? entry.label : entry.provider,
          secret: entry.secret,
          keyHint: typeof entry.keyHint === 'string' ? entry.keyHint : '',
          createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : null,
        };
        if (typeof entry.customSourceId === 'string' && entry.customSourceId) {
          clean.customSourceId = entry.customSourceId;
        }
        entries.push(clean);
      }
      const customSources = [];
      if (Array.isArray(parsed.customSources)) {
        for (const source of parsed.customSources) {
          if (
            source &&
            typeof source.id === 'string' &&
            typeof source.name === 'string' &&
            typeof source.url === 'string'
          ) {
            customSources.push({
              id: source.id,
              name: source.name,
              url: source.url,
              header: typeof source.header === 'string' ? source.header : 'Authorization',
              prefix: typeof source.prefix === 'string' ? source.prefix : 'Bearer ',
              path: typeof source.path === 'string' ? source.path : '',
              currency: typeof source.currency === 'string' ? source.currency : 'CNY',
              scale: Number.isFinite(Number(source.scale)) ? Number(source.scale) : 1,
              note: typeof source.note === 'string' ? source.note : '',
              createdAt: typeof source.createdAt === 'string' ? source.createdAt : null,
            });
          }
        }
      }
      this.data = { version: VAULT_VERSION, entries, customSources };
      return true;
    } catch {
      // Most likely: vault copied from another computer (DPAPI cannot decrypt
      // on a different user/machine). Never overwrite it in this state.
      this.error = '凭据保险库无法解密。若 vault.json 是从其他电脑复制来的，请删除它后重新添加来源（Windows DPAPI 不支持跨电脑解密）。';
      this.data = { version: VAULT_VERSION, entries: [], customSources: [] };
      return false;
    }
  }

  writeEnvelope(encryptedBase64) {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({ version: VAULT_VERSION, encrypted: encryptedBase64 }),
      'utf8'
    );
    fs.renameSync(tmp, this.file);
  }

  async save() {
    if (this.error) throw new Error('vault is locked after a failed load');
    if (!(await this.safeStorage.isAsyncEncryptionAvailable())) {
      throw new Error('系统加密存储不可用');
    }
    const envelope = await this.safeStorage.encryptStringAsync(JSON.stringify(this.data));
    this.writeEnvelope(envelope.toString('base64'));
  }

  getEntries() {
    return this.data.entries.map((e) => ({ ...e }));
  }

  getCustomSources() {
    return this.data.customSources.map((s) => ({ ...s }));
  }

  findCustomSource(id) {
    const source = this.data.customSources.find((s) => s.id === id);
    return source ? { ...source } : null;
  }

  async addCustomSource(source) {
    let id = source.id || `c_${crypto.randomUUID()}`;
    while (this.data.customSources.some((s) => s.id === id)) id = `c_${crypto.randomUUID()}`;
    const clean = {
      id,
      name: String(source.name || '').trim(),
      url: String(source.url || '').trim(),
      header: String(source.header || 'Authorization').trim(),
      prefix: String(source.prefix || ''),
      path: String(source.path || '').trim(),
      currency: String(source.currency || 'CNY').toUpperCase(),
      scale: Number.isFinite(Number(source.scale)) ? Number(source.scale) : 1,
      note: String(source.note || '').trim(),
      createdAt: new Date().toISOString(),
    };
    this.data.customSources.push(clean);
    await this.save();
    return { ...clean };
  }

  async removeCustomSource(id) {
    const sourceId = String(id);
    const beforeSources = this.data.customSources.length;
    const beforeEntries = this.data.entries.length;
    this.data.customSources = this.data.customSources.filter((s) => s.id !== sourceId);
    this.data.entries = this.data.entries.filter(
      (e) => e.customSourceId !== sourceId && e.provider !== `custom:${sourceId}`
    );
    const removed = beforeSources - this.data.customSources.length + (beforeEntries - this.data.entries.length);
    if (removed > 0) await this.save();
    return removed;
  }

  findBySecret(provider, secret) {
    return this.data.entries.find((e) => e.provider === provider && e.secret === secret) || null;
  }

  async addEntries(newEntries) {
    if (!Array.isArray(newEntries) || newEntries.length === 0) return [];
    const existingIds = new Set(this.data.entries.map((e) => e.id));
    const added = [];
    for (const entry of newEntries) {
      if (!entry || !entry.secret || !entry.provider) continue;
      let id = entry.id || CredentialVault.newId();
      while (existingIds.has(id)) id = CredentialVault.newId();
      existingIds.add(id);
      const clean = {
        id,
        provider: String(entry.provider),
        label: String(entry.label || entry.provider),
        secret: String(entry.secret),
        keyHint: String(entry.keyHint || `••••${String(entry.secret).slice(-4)}`),
        createdAt: entry.createdAt || new Date().toISOString(),
      };
      if (entry.customSourceId) clean.customSourceId = String(entry.customSourceId);
      this.data.entries.push(clean);
      added.push({ ...clean });
    }
    if (added.length > 0) await this.save();
    return added;
  }

  async removeByProvider(provider) {
    const before = this.data.entries.length;
    this.data.entries = this.data.entries.filter((e) => e.provider !== provider);
    const removed = before - this.data.entries.length;
    if (removed > 0) await this.save();
    return removed;
  }

  async clearAll() {
    this.data.entries = [];
    this.data.customSources = [];
    await this.save();
  }
}

module.exports = { CredentialVault, VAULT_VERSION };
