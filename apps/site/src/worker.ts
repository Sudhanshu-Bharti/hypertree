// Owns the key: key generation (~300 ms) and signing run here so the page never freezes. The seed stays in this worker
// and leaves it only when the visitor asks to see it.
import { generateKey, messageFromText, type Key } from '@quantum-sign/core';

export type Request = { id: number } & ({ type: 'keygen' } | { type: 'sign'; text: string } | { type: 'seed' });
export type Response =
  | { id: number; type: 'keygen'; publicKey: Uint8Array; ms: number }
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
    } else if (!key) {
      reply({ id: data.id, type: 'error', message: 'Make a key first.' });
    } else if (data.type === 'sign') {
      const message = messageFromText(data.text);
      const t = performance.now();
      const signature = key.sign(message);
      reply({ id: data.id, type: 'sign', message, signature, ms: performance.now() - t });
    } else {
      reply({ id: data.id, type: 'seed', seed: key.exportSeed() });
    }
  } catch (e) {
    reply({ id: data.id, type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
