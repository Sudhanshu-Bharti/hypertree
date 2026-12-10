import init, * as wasm from '../wasm/quantum_sign_wasm.js';

const url = new URL('../wasm/quantum_sign_wasm_bg.wasm', import.meta.url);
let loading: Promise<typeof wasm> | undefined;

/** Loads the WASM module once; concurrent callers share the same promise, and a failed load is retried next call. */
export function load(): Promise<typeof wasm> {
  loading ??= (async () => {
    const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
    // Browsers fetch the URL; Node can't fetch file: URLs, so it reads the file. The specifier is a variable so
    // bundlers don't try to pull node:fs into browser builds.
    const fsModule = 'node:fs/promises';
    const source = proc?.versions?.node
      ? await ((await import(/* @vite-ignore */ /* webpackIgnore: true */ fsModule)) as { readFile(path: URL): Promise<Uint8Array> }).readFile(url)
      : url;
    await init({ module_or_path: source });
    return wasm;
  })();
  loading.catch(() => (loading = undefined));
  return loading;
}
