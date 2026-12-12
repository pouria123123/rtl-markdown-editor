import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';

await fs.mkdir('dist', { recursive: true });
const results = await Promise.all([
  build({ entryPoints: ['src/extension.ts'], outfile: 'dist/extension.cjs', bundle: true, platform: 'node', format: 'cjs', target: 'node18', external: ['vscode'], metafile: true, legalComments: 'eof' }),
  build({ entryPoints: ['src/webview.ts'], outfile: 'dist/webview.js', bundle: true, platform: 'browser', format: 'iife', target: 'chrome120', metafile: true, legalComments: 'eof' }),
  build({ entryPoints: ['src/sync-core.ts'], outfile: 'dist/sync-core.cjs', bundle: true, platform: 'node', format: 'cjs', target: 'node18', metafile: true, legalComments: 'eof' }),
  build({ entryPoints: ['src/preview.ts'], outfile: 'dist/preview.cjs', bundle: true, platform: 'node', format: 'cjs', target: 'node18', metafile: true })
]);
await fs.copyFile('src/webview.css', 'dist/webview.css');
await fs.copyFile('src/preview.css', 'dist/preview.css');
const roots = new Set();
for (const result of results) for (const input of Object.keys(result.metafile.inputs)) {
  if (!input.startsWith('node_modules/')) continue;
  const parts = input.split('/');
  roots.add(parts[1].startsWith('@') ? parts.slice(0, 3).join('/') : parts.slice(0, 2).join('/'));
}
const notices = [];
for (const root of [...roots].sort()) {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const name = (await fs.readdir(root)).find(n => /^licen[cs]e(?:\.txt|\.md)?$/i.test(n));
  if (!name) throw new Error(`Missing bundled dependency license: ${root}`);
  notices.push(`${pkg.name} ${pkg.version}\n${await fs.readFile(path.join(root, name), 'utf8')}`);
}
await fs.writeFile('dist/THIRD_PARTY_NOTICES.txt', notices.join('\n\n' + '='.repeat(72) + '\n\n'));
console.log('Built extension, offline webview, and dependency license notices.');
