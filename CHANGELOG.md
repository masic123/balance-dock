# Changelog

## v1.3.0 — 2026-12-20 (arbitrary balance sources, unsigned pre-release)

### Added

- **Generic custom balance endpoint**: the first choice in onboarding is now「自定义余额接口」. Configure any HTTPS GET JSON API with a display name, URL, arbitrary-format API key, auth header name/prefix, optional JSON balance path, currency code, amount scale and note. The endpoint is called once read-only to validate; only then is it saved.
- Auto-detection of common balance fields when no JSON path is provided; explicit dot/bracket paths (e.g. `wallet.credits`) and numeric strings with symbols/thousands separators are supported.
- Encrypted custom source configuration in `vault.json`; each custom source renders as an independently grouped row. Removing a custom source with confirmation also removes its encrypted config and key.
- Safe validation errors for missing JSON fields, non-HTTPS URLs, invalid headers/scales, duplicate names and bad keys; errors do not echo arbitrary response values.
- Public synthetic demo illustration: fictional source names/amounts, local mock HTTPS endpoint, procedurally generated background (no wallpaper, real balances or real accounts).
- Generic public docs/roadmap and vendored-neutral README.

### Tests

- Unit tests: 54 passed (added custom JSON path/auth/scale/error tests and vault custom source persistence/removal).
- Packaged app QA: main UI/regression 42, onboarding/vault 25, custom-source mock flow 16.
- Custom-source QA uses a local self-signed HTTPS mock server, fictional keys and fictional sources only.

### Notes

- Installer remains **UNSIGNED** (`NotSigned`) until a code-signing certificate is supplied. Windows SmartScreen may warn.
- Custom endpoints require HTTPS in this version. Only GET JSON balance queries are supported; `POST` and multi-key custom sources are roadmap items.

## v1.2.0 — 2026-12-20 (Productization M1, unsigned pre-release)

### Added

- First-run onboarding window for Windows users: choose a source, paste a key, run a real read-only validation, then save. Also supports one-click import of a legacy `api.txt` with deduplication.
- Source manager: add more keys, update account-level credentials for optional presets, remove a source with confirmation, import legacy keys.
- Encrypted credential vault (`src/main/vault.js`): all API keys are encrypted with Windows DPAPI via Electron `safeStorage`, stored as ciphertext only in `%APPDATA%\BalanceDock\vault.json`. An undecryptable vault is locked and never overwritten.
- electron-builder NSIS installer: per-user install (no admin), desktop/Start Menu shortcuts, uninstaller, changeable install dir. `npm run dist` builds installer, blockmap, `SHA256SUMS.txt`, `BUILD_INFO.json`.
- Portable ZIP; MIT license; version/about line in settings.

### Changed

- v1.1.x users are migrated once: keys from desktop `api.txt` are imported into the encrypted vault; original `api.txt` is never modified or deleted. After migration the vault is the source of truth.
- Optional built-in presets are convenience shortcuts and can be ignored in favor of custom sources.
- Settings「数据源」replaced by「凭据保险库」with manager access.

### Preserved

- Transparent wallpaper-inspired glass UI, 380px rounded window, no opaque backdrop.
- Same-source grouping and dedupe of equal account-level balances; per-currency totals without FX conversion.
- Auto refresh, manual/tray refresh, stale-data fallback, tray, pin, auto-launch, encrypted settings, cached snapshot.

## v1.1.0 — earlier prototype

- Transparent wallpaper-style widget, grouped rows, and support for a relay whose wallet is settled in CNY even though its API labels the unit as USD. Superseded by the generic custom-source model for adding other relays.
