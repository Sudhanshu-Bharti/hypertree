import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const pkgDir = fileURLToPath(new URL('..', import.meta.url));

test('the npm tarball carries the WASM, the build, the README and both licences', () => {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: pkgDir, encoding: 'utf8', shell: process.platform === 'win32' });
  const files: string[] = JSON.parse(out)[0].files.map((f: { path: string }) => f.path);
  for (const f of ['wasm/quantum_sign_wasm_bg.wasm', 'wasm/quantum_sign_wasm.js', 'dist/index.js', 'dist/index.d.ts', 'README.md', 'LICENSE-MIT', 'LICENSE-APACHE']) {
    expect(files).toContain(f);
  }
}, 60_000);
