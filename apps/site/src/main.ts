import { verify, verifierCalldata } from '@quantum-sign/core';
import { NETWORKS, onchainVerify, type ChainId, type OnchainResult } from './chain';
import { mountAccount } from './account';
import { mountMap } from './map';
import { mountPrices } from './price';
import * as vault from './vault';
import type { Request, Response } from './worker';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const ms = (n: number) => `${Math.round(n).toLocaleString('en-US')} ms`;
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Reply<T extends Response['type']> = Extract<Response, { type: T }>;
type Ask = Request extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never;

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
let nextId = 0;
const pending = new Map<number, { resolve: (r: Response) => void; reject: (e: Error) => void }>();
worker.onmessage = ({ data }: MessageEvent<Response>) => {
  const p = pending.get(data.id);
  pending.delete(data.id);
  if (data.type === 'error') p?.reject(new Error(data.message));
  else p?.resolve(data);
};
// A worker that fails to load or crashes fails every open request, so no button waits forever.
worker.onerror = (e) => {
  e.preventDefault();
  for (const p of pending.values()) p.reject(new Error('the signing worker stopped'));
  pending.clear();
};

function ask<T extends Ask['type']>(req: Extract<Ask, { type: T }>): Promise<Reply<T>> {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (r: Response) => void, reject });
    worker.postMessage({ ...req, id });
  });
}

const map = mountMap($('#map'), $<HTMLOutputElement>('#readout'));
const prices = mountPrices($<HTMLTableElement>('.prices'), $('#price-best'), $('#price-best-unit'));
const state: { publicKey?: Uint8Array; message?: Uint8Array; signature?: Uint8Array } = {};
const account = mountAccount($('#account'), {
  signRaw: async (message) => {
    const { signature } = await ask({ type: 'signRaw', message });
    counted();
    return signature;
  },
  publicKey: () => state.publicKey,
});

type Tone = 'ok' | 'bad' | 'cool' | 'idle';
function setChip(el: HTMLOutputElement, text: string, tone: Tone) {
  el.value = text;
  el.dataset.tone = tone;
}

function resetChecks() {
  setChip($('#local-result'), 'not checked', 'idle');
  document.querySelectorAll<HTMLOutputElement>('.networks output').forEach((o) => setChip(o, 'not checked', 'idle'));
}

async function busy<T>(btn: HTMLButtonElement, work: () => Promise<T>): Promise<T> {
  btn.setAttribute('aria-busy', 'true');
  btn.disabled = true;
  try {
    return await work();
  } finally {
    btn.removeAttribute('aria-busy');
    btn.disabled = false;
  }
}

/** Everything that belongs to the current key: forgotten before a new key arrives. */
function forgetKey() {
  Object.assign(state, { publicKey: undefined, message: undefined, signature: undefined });
  $<HTMLOutputElement>('#seed').value = '';
  $<HTMLOutputElement>('#sig-size').value = 'not yet';
  $<HTMLOutputElement>('#sign-ms').value = 'not yet';
  map.setSignature(null);
  resetChecks();
  account.keyChanged();
}

function useKey(publicKey: Uint8Array, took: string) {
  state.publicKey = publicKey;
  $<HTMLOutputElement>('#pk').value = hex(publicKey);
  $<HTMLOutputElement>('#keygen-ms').value = took;
  account.keyChanged();
  showVault();
}

/** Whether a key is kept on this device, whether it is this one, and how often it has signed here. */
function showVault() {
  const kept = vault.saved();
  const mine = kept && state.publicKey && kept.publicKey === hex(state.publicKey);
  $('[data-action="vault-unlock"]').hidden = !kept || !!mine;
  $('[data-action="vault-forget"]').hidden = !kept;
  $('[data-action="vault-save"]').hidden = !!kept; // one record: Forget first, so nothing is overwritten
  const uses = kept ? `, ${kept.uses.toLocaleString('en-US')} signature${kept.uses === 1 ? '' : 's'}` : '';
  $<HTMLOutputElement>('#vault-status').value = !kept ? 'not kept on this device' : mine ? `kept on this device${kept.uses ? uses : ''}` : 'another key is kept on this device';
}

/** One signing request by the current key: the scheme's limit counts requests, so the device keeps a tally. */
function counted() {
  if (state.publicKey) vault.count(state.publicKey);
  showVault();
}

async function keepOnDevice(btn: HTMLButtonElement) {
  const status = $<HTMLOutputElement>('#vault-status');
  const publicKey = state.publicKey;
  if (!publicKey) return void (status.value = 'make a key first');
  try {
    await busy(btn, async () => {
      const { seed } = await ask({ type: 'seed' });
      try {
        await vault.save(seed, publicKey);
      } finally {
        seed.fill(0);
      }
    });
    showVault();
  } catch (e) {
    status.value = e instanceof vault.NoPrf ? 'this passkey can’t encrypt a key; nothing was saved' : `not saved: ${reason(e)}`;
  }
}

async function unlockSaved(btn: HTMLButtonElement) {
  const status = $<HTMLOutputElement>('#unlock-status');
  const kept = vault.saved();
  let seed: Uint8Array | undefined;
  try {
    seed = await busy(btn, () => vault.unlock());
  } catch {
    return void (status.value = 'couldn’t unlock the saved key');
  }
  try {
    const r = await ask({ type: 'import', seed });
    if (hex(r.publicKey) !== kept?.publicKey) throw new Error('the saved seed made another key');
    forgetKey();
    useKey(r.publicKey, 'unlocked');
    status.value = 'using the saved key';
  } catch (e) {
    status.value = `couldn’t unlock the saved key: ${reason(e)}`;
  } finally {
    seed.fill(0);
  }
}

async function keygen(btn: HTMLButtonElement): Promise<boolean> {
  forgetKey();
  try {
    const r = await busy(btn, () => ask({ type: 'keygen' }));
    useKey(r.publicKey, ms(r.ms));
    return true;
  } catch (e) {
    $<HTMLOutputElement>('#pk').value = `couldn’t make a key: ${reason(e)}`;
    $<HTMLOutputElement>('#keygen-ms').value = 'not yet';
    return false;
  }
}

async function sign(btn: HTMLButtonElement) {
  if (!state.publicKey && !(await keygen($('[data-action="keygen"]')))) return;
  const text = $<HTMLInputElement>('#text').value;
  try {
    const r = await busy(btn, () => ask({ type: 'sign', text }));
    Object.assign(state, { message: r.message, signature: r.signature });
    counted();
    $<HTMLOutputElement>('#sig-size').value = `${r.signature.length.toLocaleString('en-US')} B`;
    $<HTMLOutputElement>('#sign-ms').value = ms(r.ms);
    $('#map-msg').textContent = text;
    map.setSignature(r.signature);
    prices.setCalldata(verifierCalldata(state.publicKey!, r.message, r.signature));
    resetChecks();
    await verifyLocal();
  } catch (e) {
    $<HTMLOutputElement>('#sig-size').value = `couldn’t sign: ${reason(e)}`;
  }
}

async function verifyLocal() {
  const out = $<HTMLOutputElement>('#local-result');
  const { publicKey, message, signature } = state;
  if (!publicKey || !message || !signature) return setChip(out, 'sign something first', 'idle');
  const ok = await verify(publicKey, message, signature);
  if (state.signature === signature) setChip(out, ok ? 'valid' : 'invalid', ok ? 'ok' : 'bad');
}

function chainText(result: OnchainResult, name: string): [string, Tone] {
  if (result === 'valid') return ['valid', 'ok'];
  if (result === 'invalid') return ['invalid', 'bad'];
  if (result === 'not-deployed') return ['verifier not yet deployed on this network', 'idle'];
  const localOk = $<HTMLOutputElement>('#local-result').dataset.tone === 'ok';
  return [localOk ? `couldn’t reach ${name}. Local verification still valid.` : `couldn’t reach ${name}.`, 'bad'];
}

async function verifyChain(btn: HTMLButtonElement) {
  const row = btn.closest<HTMLTableRowElement>('tr')!;
  const chainId = Number(row.dataset.chain) as ChainId;
  const out = row.querySelector<HTMLOutputElement>('output')!;
  const { publicKey, message, signature } = state;
  if (!publicKey || !message || !signature) return setChip(out, 'sign something first', 'idle');
  setChip(out, 'asking…', 'cool');
  const result = await busy(btn, () => onchainVerify(chainId, verifierCalldata(publicKey, message, signature)));
  if (state.signature !== signature) return; // signed again meanwhile: this answer is about an older signature
  setChip(out, ...chainText(result, NETWORKS[chainId].name));
}

async function revealSeed(btn: HTMLButtonElement) {
  const out = $<HTMLOutputElement>('#seed');
  try {
    out.value = hex((await busy(btn, () => ask({ type: 'seed' }))).seed);
  } catch (e) {
    out.value = reason(e);
  }
}

async function importSeed(btn: HTMLButtonElement) {
  const status = $<HTMLOutputElement>('#seed-status');
  const text = $<HTMLInputElement>('#seed-in').value.trim().replace(/^0x/i, '');
  if (!/^[0-9a-f]{64}$/i.test(text)) return void (status.value = 'not a 32-byte seed');
  const seed = Uint8Array.from(text.match(/../g)!, (b) => parseInt(b, 16));
  try {
    const r = await busy(btn, () => ask({ type: 'import', seed }));
    forgetKey();
    useKey(r.publicKey, 'from a seed');
    status.value = 'using this seed';
  } catch (e) {
    status.value = reason(e);
  }
}

async function copy(btn: HTMLButtonElement) {
  await navigator.clipboard?.writeText(btn.dataset.copy!).catch(() => undefined);
  btn.dataset.copied = 'true';
  setTimeout(() => delete btn.dataset.copied, 1500);
}

document.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!btn) return;
  const action = btn.dataset.action;
  if (btn.dataset.copy) void copy(btn);
  else if (action === 'keygen') void keygen(btn);
  else if (action === 'sign') void sign(btn);
  else if (action === 'verify-local') void verifyLocal();
  else if (action === 'verify-chain') void verifyChain(btn);
  else if (action === 'seed') void revealSeed(btn);
  else if (action === 'import') void importSeed(btn);
  else if (action === 'account-send') void account.send();
  else if (action === 'vault-save') void keepOnDevice(btn);
  else if (action === 'vault-unlock') void unlockSaved(btn);
  else if (action === 'vault-forget') {
    vault.forget();
    showVault();
  }
  else if (action === 'focus-message') {
    const t = $<HTMLInputElement>('#text');
    t.focus();
    t.select();
  }
});

$<HTMLInputElement>('#text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void sign($('[data-action="sign"]'));
});

// The page opens on a real, checked signature: a fresh key signs "gm" in the worker, so the map arrives filled.
void (async () => {
  if (await keygen($('[data-action="keygen"]'))) await sign($('[data-action="sign"]'));
})();
