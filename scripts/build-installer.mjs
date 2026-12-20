// Build a per-user Windows NSIS installer with electron-builder.
// Usage: npm run dist
//
// Code signing: set CSC_LINK/CSC_KEY_PASSWORD (or plug in a certificate) before
// running for a public release. Without a certificate this still builds an
// unsigned installer and clearly marks it as such.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist-installer');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const signed = Boolean(process.env.CSC_LINK || process.env.WIN_CSC_LINK || process.env.CSC_NAME);
if (!signed) {
  console.warn('[dist] No code-signing certificate configured; building an UNSIGNED installer.');
  console.warn('[dist] Public release is blocked until the installer and app are Authenticode signed.');
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (!signed) env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

const builderBin = path.join(
  root,
  'node_modules',
  'electron-builder',
  'out',
  'cli',
  'cli.js'
);
if (!fs.existsSync(builderBin)) throw new Error('electron-builder CLI not found');

const args = [builderBin, '--win', 'nsis', '--x64', '--publish', 'never'];
console.log(`[dist] BalanceDock v${pkg.version} → ${path.relative(root, outDir)}`);
const code = await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, args, {
    cwd: root,
    env,
    stdio: 'inherit',
    windowsHide: false,
  });
  child.on('error', reject);
  child.on('exit', (c) => resolve(c === null ? 1 : c));
});
if (code !== 0) process.exit(code);

const files = fs
  .readdirSync(outDir, { withFileTypes: true })
  .filter((d) => d.isFile() && d.name !== 'SHA256SUMS.txt' && d.name !== 'builder-debug.yml')
  .map((d) => path.join(outDir, d.name))
  .sort();
const lines = [];
for (const file of files) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  lines.push(`${hash}  ${path.basename(file)}`);
  const st = fs.statSync(file);
  console.log(`[dist] ${path.basename(file)}  ${(st.size / 1024 / 1024).toFixed(1)} MB`);
}
fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), lines.join('\n') + '\n', 'utf8');
fs.writeFileSync(
  path.join(outDir, 'BUILD_INFO.json'),
  JSON.stringify(
    {
      product: 'BalanceDock',
      productName: '余额坞',
      version: pkg.version,
      builtAt: new Date().toISOString(),
      signed,
      signingNote: signed ? 'certificate supplied via environment' : 'UNSIGNED — public release requires an OV/EV/Trusted Signing certificate',
      files: files.map((f) => path.basename(f)),
    },
    null,
    2
  ),
  'utf8'
);
console.log(`[dist] done. signed=${signed}`);
