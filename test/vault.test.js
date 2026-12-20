'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CredentialVault, VAULT_VERSION } = require('../src/main/vault');
const {
  accountFromVaultEntry,
  accountForAliyunAccessKey,
  defaultLabelForProvider,
} = require('../src/main/accounts');

class FakeSafeStorage {
  constructor() {
    this.available = true;
    this.encryptCalls = 0;
  }
  async isAsyncEncryptionAvailable() {
    return this.available;
  }
  async encryptStringAsync(plain) {
    this.encryptCalls += 1;
    return Buffer.from(`ENC:v1:${Buffer.from(plain, 'utf8').toString('base64')}`, 'utf8');
  }
  async decryptStringAsync(buffer) {
    const text = buffer.toString('utf8');
    if (!text.startsWith('ENC:v1:')) throw new Error('bad ciphertext');
    return { result: Buffer.from(text.slice(7), 'base64').toString('utf8'), shouldReEncrypt: false };
  }
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'balance-dock-vault-test-'));
}

test('vault starts empty and writes only ciphertext to disk', async () => {
  const dir = tempDir();
  const safe = new FakeSafeStorage();
  const vault = new CredentialVault(dir, safe);
  assert.equal(await vault.load(), true);
  assert.deepEqual(vault.getEntries(), []);
  await vault.addEntries([
    { provider: 'deepseek', label: 'deepseek', secret: 'sk-super-secret-value-1234' },
  ]);
  const raw = fs.readFileSync(path.join(dir, 'vault.json'), 'utf8');
  assert.ok(!raw.includes('sk-super-secret-value-1234'));
  const envelope = JSON.parse(raw);
  assert.equal(envelope.version, VAULT_VERSION);
  assert.equal(typeof envelope.encrypted, 'string');
  const entries = vault.getEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].provider, 'deepseek');
  assert.equal(entries[0].keyHint, '••••1234');
  assert.ok(entries[0].id.startsWith('v_'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('vault round-trips across instances and keeps metadata', async () => {
  const dir = tempDir();
  const safe = new FakeSafeStorage();
  const v1 = new CredentialVault(dir, safe);
  await v1.load();
  await v1.addEntries([
    { id: 'kimi', provider: 'kimi', label: 'kimi', secret: 'sk-kimi-1234567890', keyHint: '••••7890' },
  ]);
  const v2 = new CredentialVault(dir, safe);
  assert.equal(await v2.load(), true);
  const entries = v2.getEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, 'kimi');
  assert.equal(entries[0].secret, 'sk-kimi-1234567890');
  assert.equal(entries[0].keyHint, '••••7890');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('vault avoids duplicate ids and removes by provider', async () => {
  const dir = tempDir();
  const safe = new FakeSafeStorage();
  const vault = new CredentialVault(dir, safe);
  await vault.load();
  const added = await vault.addEntries([
    { id: 'dup', provider: 'deepseek', secret: 'sk-aaaaaaaaaaaaaaaa' },
    { id: 'dup', provider: 'deepseek', secret: 'sk-bbbbbbbbbbbbbbbb' },
    { id: 'other', provider: 'kimi', secret: 'sk-cccccccccccccccc' },
  ]);
  assert.equal(added.length, 3);
  assert.equal(new Set(added.map((a) => a.id)).size, 3);
  assert.equal(await vault.removeByProvider('deepseek'), 2);
  assert.deepEqual(vault.getEntries().map((e) => e.provider), ['kimi']);
  const reloaded = new CredentialVault(dir, safe);
  await reloaded.load();
  assert.equal(reloaded.getEntries().length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('vault refuses to overwrite a vault that cannot be decrypted', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'vault.json'), JSON.stringify({ version: 1, encrypted: 'bm90LWEtdmF1bHQ=' }));
  const safe = new FakeSafeStorage();
  const vault = new CredentialVault(dir, safe);
  assert.equal(await vault.load(), false);
  assert.ok(vault.error.includes('DPAPI'));
  await assert.rejects(vault.addEntries([{ provider: 'kimi', secret: 'sk-1234567890' }]), /locked/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('vault reports encryption unavailable without throwing on load', async () => {
  const dir = tempDir();
  const safe = new FakeSafeStorage();
  const vault = new CredentialVault(dir, safe);
  await vault.load();
  await vault.addEntries([{ provider: 'kimi', secret: 'sk-abcdefghijk' }]);
  safe.available = false;
  const reopened = new CredentialVault(dir, safe);
  assert.equal(await reopened.load(), false);
  assert.ok(reopened.error);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('accountFromVaultEntry uses stored provider and canonical fallbacks', () => {
  const rec = accountFromVaultEntry({
    id: 'v_1',
    provider: 'dieqiyun',
    label: '蝶祈云',
    secret: 'sk-relay-1234567890',
    keyHint: '••••7890',
  });
  assert.equal(rec.id, 'v_1');
  assert.equal(rec.provider, 'dieqiyun');
  assert.equal(rec.brand, 'dieqiyun');
  assert.equal(rec.glyph, '蝶');
  assert.equal(rec.key, 'sk-relay-1234567890');
  assert.equal(rec.rechargeUrl, 'https://www.dieqiyun.top/keys');

  // A custom label that doesn't match the stored provider must not reroute it.
  const kimi = accountFromVaultEntry({
    id: 'v_2',
    provider: 'kimi',
    label: 'my deepseek label',
    secret: 'sk-kimi-1234567890',
  });
  assert.equal(kimi.provider, 'kimi');
  assert.equal(kimi.brand, 'kimi');
  assert.equal(kimi.glyph, 'K');

  assert.equal(defaultLabelForProvider('dieqiyun'), '蝶祈云');
  assert.equal(accountFromVaultEntry({ provider: 'nope', secret: 'sk-x12345678' }), null);
});

test('synthetic Aliyun account exists only as an account-level fallback', () => {
  const rec = accountForAliyunAccessKey();
  assert.equal(rec.provider, 'aliyun');
  assert.equal(rec.id, 'aliyun-access-key');
  assert.equal(rec.rechargeUrl, 'https://billing-cost.console.aliyun.com/fortune/fund-management/recharge');
});
