// Owns the key: key generation (~300 ms) and signing run here so the page never freezes. The seed stays in this worker
// and leaves it only when the visitor asks to see it.
import { generateKey, messageFromText, type Key } from '@quantum-sign/core';

export type Request = { id: number } & (
  | { type: 'keygen' }
  | { type: 'import'; seed: Uint8Array }
  | { type: 'sign'; text: string }
  | { type: 'signRaw'; message: Uint8Array }
  | { type: 'seed' }
);
export type Response =
  | { id: number; type: 'keygen'; publicKey: Uint8Array; ms: number }
  | { id: number; type: 'import'; publicKey: Uint8Array }
  | { id: number; type: 'signRaw'; signature: Uint8Array }
  | { id: number; type: 'sign'; message: Uint8Array; signature: Uint8Array; ms: number }
  | { id: number; type: 'seed'; seed: Uint8Array }
  | { id: number; type: 'error'; message: string };

let key: Key | undefined;

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  const reply = (r: Response) => self.postMessage(r);
  try {
    if (data.type === 'keygen') {
      key?.free();
      const t = performance.now();
      key = await generateKey();
      reply({ id: data.id, type: 'keygen', publicKey: key.publicKey, ms: performance.now() - t });
    } else if (data.type === 'import') {
      const next = await generateKey(data.seed); // throws on a wrong-length seed, keeping the current key
      key?.free();
      key = next;
      reply({ id: data.id, type: 'import', publicKey: key.publicKey });
    } else if (!key) {
      reply({ id: data.id, type: 'error', message: 'Make a key first.' });
    } else if (data.type === 'sign') {
      const message = messageFromText(data.text);
      const t = performance.now();
      const signature = key.sign(message);
      reply({ id: data.id, type: 'sign', message, signature, ms: performance.now() - t });
    } else if (data.type === 'signRaw') {
      reply({ id: data.id, type: 'signRaw', signature: key.sign(data.message) });
    } else {
      reply({ id: data.id, type: 'seed', seed: key.exportSeed() });
    }
  } catch (e) {
    reply({ id: data.id, type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
