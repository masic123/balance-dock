# Roadmap

BalanceDock (余额坞) is a local-first Windows desktop widget for read-only API balance checks. This roadmap is intentionally vendor-neutral: the main integration path is **any HTTPS JSON balance endpoint**, not a fixed list of providers.

## Shipped

### v1.2.0 — productization M1
- Per-user NSIS installer, desktop/Start Menu shortcuts, uninstaller, portable ZIP.
- First-run onboarding, source manager, encrypted DPAPI credential vault.
- One-time legacy `api.txt` import (original file untouched); encrypted cache metadata.
- Packaging whitelist and checksummed release artifacts.

### v1.3.0 — arbitrary balance sources
- **Custom HTTPS JSON balance endpoint** as the first source in onboarding: user-defined name, URL, arbitrary API key, auth header name/prefix, optional JSON field path, currency code, scale, note.
- Auto-detection for common top-level/nested balance fields when no JSON path is given; explicit dot/bracket paths for anything else.
- Header presets/override, strict HTTPS, format validation, safe error hints that do not echo response values or secrets.
- Custom source configs are stored inside the encrypted vault; each custom source renders as its own row and can be removed with confirmation.
- Source selection presets remain optional convenience shortcuts; they are not required to use the app.
- Demo illustration uses only fictional source names, fictional amounts, a local mock endpoint and a procedurally generated background.

## Next

### M2 — maintainable distribution
- Code signing (OV/EV certificate or Azure Trusted Signing) before public distribution; signed releases and SmartScreen reputation.
- `electron-updater` update checks, signed metadata, staged rollout/rollback.
- Provider adapter contract tests and fixture capture; `net.fetch` for system proxy / enterprise certificate stores.
- Explicit multi-account/multi-source model; rename and edit custom interfaces without re-entering the key.
- Import/export of non-secret configuration; full diagnostics export with secrets redacted.

### M3 — extensible and polish
- Custom source presets/templates with JSON-path hints and optional response unit field mapping.
- Multiple keys per custom source; optional headers; optional POST/method support only if it remains read-only and safe.
- Localization (English/Chinese), accessibility/readability mode, low-balance notification (opt-in).
- Community-contributed endpoint presets kept in a separate optional catalog, never hardcoded as the only options.

## Design principles

1. **Generic by default.** New vendors should not require an app release. A user-configurable HTTPS JSON balance endpoint is the baseline integration.
2. **Local and read-only.** No telemetry; secrets remain in the main process; only GET balance queries.
3. **Safe defaults.** HTTPS only for custom endpoints, strict CSP/sandbox, DPAPI encrypted vault, never overwrite an undecryptable vault.
4. **Honest docs and demos.** Public documentation and screenshots use fictional names, values and generated backgrounds; no real user data.
5. **Tested releases.** Unit tests cover parsers/vault; packaged-app end-to-end tests cover UI flows with isolated temporary profiles and local mocks where possible.
