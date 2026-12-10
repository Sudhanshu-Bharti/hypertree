import { expect, test, vi } from 'vitest';

test('a failed WASM load is retried on the next call, not cached', async () => {
  const real = WebAssembly.instantiate;
  let failed = false;
  vi.spyOn(WebAssembly, 'instantiate').mockImplementation(((source: BufferSource, imports?: WebAssembly.Imports) => {
    if (!failed && imports && './quantum_sign_wasm_bg.js' in imports) {
      failed = true;
      return Promise.reject(new Error('flaky network'));
    }
    return real.call(WebAssembly, source, imports);
  }) as typeof WebAssembly.instantiate);
  const core = await import('../src/index.js');
  await expect(core.generateKey()).rejects.toThrow('flaky network');
  expect((await core.generateKey()).publicKey).toHaveLength(36);
});
