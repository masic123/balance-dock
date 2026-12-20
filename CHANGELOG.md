# Changelog

## v1.2.0 — 2026-12-20 (Productization M1, unsigned pre-release)

### Added

- **First-run onboarding window** for Windows users: choose a provider, paste a key, run a real read-only validation, then save. Supports DeepSeek, Kimi, MiniMax, Alibaba Cloud (AccessKey) and 蝶祈云, plus one-click import of a legacy `api.txt`.
- **Source manager**: add more keys, update Alibaba Cloud AccessKey, remove a source with confirmation, import legacy keys. Open from widget Settings → 凭据保险库 → 管理.
- **Encrypted credential vault** (`src/main/vault.js`): all API keys are encrypted with Windows DPAPI via Electron `safeStorage` and stored as ciphertext only in `%APPDATA%\BalanceDock\vault.json`. A vault that cannot be decrypted is locked and never overwritten.
- **electron-builder NSIS installer**: per-user install (no admin), desktop/Start Menu shortcuts, uninstaller, configurable install directory, optional run after finish. `npm run dist` builds installer, blockmap, `SHA256SUMS.txt`, `BUILD_INFO.json`.
- **Portable ZIP** and existing unpacked portable folder are rebuilt for v1.2.0.
- About/version line in settings, MIT license, public roadmap.

### Changed

- v1.1.x users are migrated once: keys from desktop `api.txt` are imported into the encrypted vault, `legacyImportAttempted` is recorded; original `api.txt` is never modified or deleted.
- After migration the vault is the source of truth (no longer watches `api.txt`).
- Alibaba Cloud can be configured with AccessKey only for new users (synthetic account-level source); legacy qwen/百炼 keys still group into one「阿里云」row.
- Settings → 数据源 replaced by Settings → 凭据保险库.

### Unchanged / preserved

- Transparent wallpaper-inspired glass UI, 380px rounded window, no opaque backdrop.
- Same-source grouping (DeepSeek ×2 → one row; qwen + 百炼 → 阿里云); duplicate equal balances counted once.
- 蝶祈云 wallet shown in CNY (¥) and included in headline total.
- Auto refresh 1/5/15/30 min, manual/tray refresh, stale-data fallback, tray, pin, auto-launch, cached snapshot.
- Alibaba Cloud AccessKey encrypted with DPAPI; BSS QueryAccountBalance HMAC-SHA1 signing.

### Security notes

- Renderer remains `contextIsolation` + `sandbox` + strict CSP with no `nodeIntegration`; complete keys never reach renderer.
- Published installer is **unsigned** (`NotSigned`) in this build. Windows SmartScreen may show "Unknown publisher". `CSC_LINK` / `CSC_KEY_PASSWORD` enable signing in `npm run dist`.
- DPAPI ciphertext is bound to the Windows user/machine; `vault.json` cannot be copied between computers.

### Verification

- Unit tests: 47 passed.
- Packaged app UI/regression QA (`scripts/qa-e2e.mjs`): 42 passed.
- Packaged app onboarding/vault QA (`scripts/qa-onboarding.mjs`): 25 passed.
- NSIS installer installed per-user; shortcuts and uninstall registry entry verified.
- Real upgrade from v1.1.0 migrated legacy keys into encrypted vault while preserving settings.
- Real `%APPDATA%\BalanceDock` scan found no plaintext API keys.

### Known limitations / Next (M2–M3)

- Code-signing certificate required before public distribution.
- Auto-update (`electron-updater`) not yet wired.
- `net.fetch` system-proxy compatibility, explicit multi-account source model, custom relay templates, localization, low-balance notifications and full diagnostics export are planned for M2/M3.
