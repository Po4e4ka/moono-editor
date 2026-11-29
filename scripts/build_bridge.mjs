import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = path.join(root, 'packaging', 'codex-bridge');
const cache = path.join(root, '.build');
const output = path.join(cache, 'moono-editor-bridge.vsix');
await mkdir(cache, { recursive: true });
const stage = await mkdtemp(path.join(cache, 'bridge-package-'));

try {
  const bundles = await build({
    absWorkingDir: root,
    entryPoints: {
      extension: path.join(source, 'extension.mjs'),
      'editor-mcp': path.join(source, 'editor-mcp.mjs'),
    },
    outdir: stage,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    target: 'node22',
    platform: 'node',
    external: ['vscode'],
    legalComments: 'linked',
    metafile: true,
  });
  await copyFile(path.join(source, 'package.json'), path.join(stage, 'package.json'));
  await copyFile(path.join(root, 'LICENSE'), path.join(stage, 'LICENSE.txt'));
  await copyFile(path.join(source, 'README.md'), path.join(stage, 'README.md'));

  const dependencies = new Set();
  for (const input of Object.keys(bundles.metafile.inputs)) {
    const match = input.match(/^.*?node_modules\/(?:@[^/]+\/)?[^/]+/);
    if (match) {
      dependencies.add(match[0]);
    }
  }
  const notices = [];
  for (const dependency of [...dependencies].sort()) {
    const directory = path.join(root, dependency);
    const { name, version, license } = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
    notices.push(`# ${name} ${version} (${license})`);
    for (const filename of await readdir(directory)) {
      if (/^(licen[cs]es?|notice|copying)(\.|$)/i.test(filename)) {
        notices.push(await readFile(path.join(directory, filename), 'utf8'));
      }
    }
  }
  await writeFile(path.join(stage, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n') + '\n');
  const candidate = path.join(stage, 'bridge.vsix');
  execFileSync(process.execPath, [
    path.join(root, 'node_modules', '@vscode', 'vsce', 'vsce'),
    'package', '--no-dependencies', '--allow-missing-repository', '--out', candidate,
  ], { cwd: stage, stdio: 'inherit' });
  await rename(candidate, output);
  console.log(output);
} finally {
  await rm(stage, { recursive: true, force: true });
}
