// Build a standalone Windows x64 folder with @electron/packager.
// Usage: npm run pack
import { packager } from '@electron/packager';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'release');
fs.mkdirSync(outDir, { recursive: true });
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const started = Date.now();
const appPaths = await packager({
  dir: root,
  out: outDir,
  name: 'BalanceDock',
  executableName: 'BalanceDock',
  platform: 'win32',
  arch: 'x64',
  electronVersion: '45.2.1',
  overwrite: true,
  asar: true,
  prune: true,
  icon: path.join(root, 'assets', 'icon.ico'),
  appVersion: pkg.version,
  win32metadata: {
    CompanyName: 'BalanceDock',
    FileDescription: '余额坞 · API 账户余额桌面组件',
    OriginalFilename: 'BalanceDock.exe',
    ProductName: '余额坞',
    InternalName: 'BalanceDock',
    'requested-execution-level': 'asInvoker',
  },
  ignore: [
    /^\/release($|\/)/,
    /^\/output($|\/)/,
    /^\/dist-installer($|\/)/,
    /^\/docs($|\/)/,
    /^\/scripts($|\/)/,
    /^\/test($|\/)/,
    /^\/\.git($|\/)/,
    /^\/\.tmp($|\/)/,
    /^\/README\.md$/,
    /^\/balance-badge-preview\.png$/,
    /^\/node_modules\/\.cache/,
  ],
});

console.log('PACKAGED', appPaths);
console.log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
for (const p of appPaths) {
  const exe = path.join(p, 'BalanceDock.exe');
  const stat = fs.statSync(exe);
  console.log('exe:', exe, `${(stat.size / 1024 / 1024).toFixed(1)} MB`);
}
