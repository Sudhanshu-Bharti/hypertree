import { verify, verifierCalldata } from '@quantum-sign/core';
import { NETWORKS, onchainVerify, type ChainId, type OnchainResult } from './chain';
import { mountMap } from './map';
import type { Request, Response } from './worker';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const ms = (n: number) => `${Math.round(n).toLocaleString('en-US')} ms`;

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
let nextId = 0;
const pending = new Map<number, (r: Response) => void>();
worker.onmessage = ({ data }: MessageEvent<Response>) => pending.get(data.id)?.(data);
function ask(req: Request extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never): Promise<Response> {
  const id = ++nextId;
  return new Promise((resolve) => {
    pending.set(id, (r) => (pending.delete(id), resolve(r)));
    worker.postMessage({ ...req, id });
  });
}

const map = mountMap($('#map'), $<HTMLOutputElement>('#readout'));
const state: { publicKey?: Uint8Array; message?: Uint8Array; signature?: Uint8Array } = {};

function setChip(el: HTMLOutputElement, text: string, tone: 'ok' | 'bad' | 'cool' | 'idle') {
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

async function keygen(btn: HTMLButtonElement) {
  const r = await busy(btn, () => ask({ type: 'keygen' }));
  if (r.type !== 'keygen') return;
  Object.assign(state, { publicKey: r.publicKey, message: undefined, signature: undefined });
  $<HTMLOutputElement>('#pk').value = hex(r.publicKey);
  $<HTMLOutputElement>('#keygen-ms').value = ms(r.ms);
  $<HTMLOutputElement>('#seed').value = '';
  $<HTMLOutputElement>('#sig-size').value = 'not yet';
  $<HTMLOutputElement>('#sign-ms').value = 'not yet';
  map.setSignature(null);
  resetChecks();
}

async function sign(btn: HTMLButtonElement) {
  if (!state.publicKey) await keygen($('[data-action="keygen"]'));
  const r = await busy(btn, () => ask({ type: 'sign', text: $<HTMLInputElement>('#text').value }));
  if (r.type !== 'sign') return;
  Object.assign(state, { message: r.message, signature: r.signature });
  $<HTMLOutputElement>('#sig-size').value = `${r.signature.length.toLocaleString('en-US')} B`;
  $<HTMLOutputElement>('#sign-ms').value = ms(r.ms);
  $('#map-msg').textContent = $<HTMLInputElement>('#text').value;
  map.setSignature(r.signature);
  resetChecks();
}

async function verifyLocal() {
  const out = $<HTMLOutputElement>('#local-result');
  if (!state.signature) return setChip(out, 'sign something first', 'idle');
  const ok = await verify(state.publicKey!, state.message!, state.signature);
  setChip(out, ok ? 'valid' : 'invalid', ok ? 'ok' : 'bad');
}

const CHAIN_TEXT: Record<OnchainResult, (name: string) => [string, 'ok' | 'bad' | 'cool' | 'idle']> = {
  valid: () => ['valid', 'ok'],
  invalid: () => ['invalid', 'bad'],
  'not-deployed': () => ['verifier not yet deployed on this network', 'idle'],
  unreachable: (name) => [`couldn’t reach ${name}. Local verification still valid.`, 'bad'],
};

async function verifyChain(btn: HTMLButtonElement) {
  const row = btn.closest<HTMLTableRowElement>('tr')!;
  const chainId = Number(row.dataset.chain) as ChainId;
  const out = row.querySelector<HTMLOutputElement>('output')!;
  if (!state.signature) return setChip(out, 'sign something first', 'idle');
  setChip(out, 'asking…', 'cool');
  const result = await busy(btn, () => onchainVerify(chainId, verifierCalldata(state.publicKey!, state.message!, state.signature!)));
  const [text, tone] = CHAIN_TEXT[result](NETWORKS[chainId].name);
  setChip(out, text, tone);
}

async function revealSeed(btn: HTMLButtonElement) {
  const r = await busy(btn, () => ask({ type: 'seed' }));
  $<HTMLOutputElement>('#seed').value = r.type === 'seed' ? hex(r.seed) : 'make a key first';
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
  else if (action === 'focus-message') { const t = $<HTMLInputElement>('#text'); t.focus(); t.select(); }
  else if (action === 'verify-chain') void verifyChain(btn);
  else if (action === 'seed') void revealSeed(btn);
});

$<HTMLInputElement>('#text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void sign($('[data-action="sign"]'));
});

// The page opens on a real, checked signature: a fresh key signs "gm" in the worker, so the map arrives filled.
void (async () => {
  await keygen($('[data-action="keygen"]'));
  await sign($('[data-action="sign"]'));
  await verifyLocal();
})();
