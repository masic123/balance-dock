'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ALLOWED_REFRESH = [60, 300, 900, 1800];

class SettingsStore {
  constructor(userDataDir, { defaultApiPath, safeStorage }) {
    this.dir = userDataDir;
    this.safeStorage = safeStorage;
    this.settingsFile = path.join(userDataDir, 'settings.json');
    this.cacheFile = path.join(userDataDir, 'cache.json');
    fs.mkdirSync(userDataDir, { recursive: true });
    this.defaults = {
      version: 1,
      apiPath: defaultApiPath,
      refreshSec: 300,
      alwaysOnTop: true,
      launchAtLogin: false,
      windowPos: null,
      aliyunEnc: null,
      legacyImportAttempted: false,
    };
    this.data = this.load();
  }

  load() {
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'));
    } catch {
      parsed = null;
    }
    const data = { ...this.defaults };
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.apiPath === 'string' && parsed.apiPath.trim()) data.apiPath = parsed.apiPath;
      if (ALLOWED_REFRESH.includes(parsed.refreshSec)) data.refreshSec = parsed.refreshSec;
      if (typeof parsed.alwaysOnTop === 'boolean') data.alwaysOnTop = parsed.alwaysOnTop;
      if (typeof parsed.launchAtLogin === 'boolean') data.launchAtLogin = parsed.launchAtLogin;
      if (
        parsed.windowPos &&
        typeof parsed.windowPos === 'object' &&
        Number.isFinite(parsed.windowPos.x) &&
        Number.isFinite(parsed.windowPos.y)
      ) {
        data.windowPos = { x: Math.round(parsed.windowPos.x), y: Math.round(parsed.windowPos.y) };
      }
      if (typeof parsed.aliyunEnc === 'string' && parsed.aliyunEnc.length > 0) data.aliyunEnc = parsed.aliyunEnc;
      if (parsed.legacyImportAttempted === true) data.legacyImportAttempted = true;
    }
    return data;
  }

  save() {
    const tmp = `${this.settingsFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.settingsFile);
  }

  update(patch) {
    Object.assign(this.data, patch);
    this.save();
  }

  publicSettings() {
    return {
      apiPath: this.data.apiPath,
      refreshSec: this.data.refreshSec,
      alwaysOnTop: this.data.alwaysOnTop,
      launchAtLogin: this.data.launchAtLogin,
    };
  }

  // ---- Alibaba Cloud AccessKey, encrypted with the OS credential store ----
  async getAliyunCredentials() {
    if (!this.data.aliyunEnc) return { configured: false, credentials: null, error: null };
    try {
      if (!(await this.safeStorage.isAsyncEncryptionAvailable())) {
        return { configured: false, credentials: null, error: '系统加密存储当前不可用' };
      }
      const decryptedValue = await this.safeStorage.decryptStringAsync(
        Buffer.from(this.data.aliyunEnc, 'base64')
      );
      const decrypted =
        typeof decryptedValue === 'string' ? decryptedValue : decryptedValue && decryptedValue.result;
      if (
        decryptedValue &&
        typeof decryptedValue === 'object' &&
        decryptedValue.shouldReEncrypt === true &&
        typeof decrypted === 'string'
      ) {
        // The OS rotated its key. Store the value again transparently.
        const reEncrypted = await this.safeStorage.encryptStringAsync(decrypted);
        this.data.aliyunEnc = reEncrypted.toString('base64');
        this.save();
      }
      const creds = JSON.parse(decrypted);
      if (!creds || typeof creds.accessKeyId !== 'string' || typeof creds.accessKeySecret !== 'string') {
        return { configured: false, credentials: null, error: '已保存的阿里云凭据格式异常' };
      }
      return { configured: true, credentials: creds, error: null };
    } catch {
      return {
        configured: false,
        credentials: null,
        error: '已保存的阿里云凭据无法解密，请重新填写',
      };
    }
  }

  async setAliyunCredentials(credentials) {
    if (!(await this.safeStorage.isAsyncEncryptionAvailable())) {
      throw new Error('系统加密存储不可用');
    }
    const payload = JSON.stringify({
      accessKeyId: String(credentials.accessKeyId).trim(),
      accessKeySecret: String(credentials.accessKeySecret).trim(),
    });
    this.data.aliyunEnc = (await this.safeStorage.encryptStringAsync(payload)).toString('base64');
    this.save();
  }

  clearAliyunCredentials() {
    this.data.aliyunEnc = null;
    this.save();
  }

  loadCache() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.version === 1 && parsed.results && typeof parsed.results === 'object') {
        return parsed;
      }
    } catch {
      /* cache is optional */
    }
    return null;
  }

  saveCache(payload) {
    try {
      const tmp = `${this.cacheFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, this.cacheFile);
    } catch {
      /* cache is optional */
    }
  }

  clearCache() {
    try {
      fs.rmSync(this.cacheFile, { force: true });
    } catch {
      /* ignore */
    }
  }
}

module.exports = { SettingsStore, ALLOWED_REFRESH };
