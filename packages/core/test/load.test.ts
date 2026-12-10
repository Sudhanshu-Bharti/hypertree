import { expect, test, vi } from 'vitest';

// Review Focus 2, cold: this file is the first and only thing to load the WASM in its worker.
test('concurrent first calls share one WASM load and all succeed', async () => {
  const instantiate = vi.spyOn(WebAssembly, 'instantiate');
  const core = await import('../src/index.js');
  const [a, ok, b] = await Promise.all([core.generateKey(), core.verify(new Uint8Array(36), new Uint8Array(36), new Uint8Array(5646)), core.generateKey()]);
  expect(a.publicKey).toHaveLength(36);
  expect(b.publicKey).toHaveLength(36);
  expect(ok).toBe(false);
  // count only our module's loads: Node's own fetch instantiates its llhttp WASM through the same API
  const ours = instantiate.mock.calls.filter(([, imports]) => imports && './quantum_sign_wasm_bg.js' in imports);
  expect(ours).toHaveLength(1);
});
