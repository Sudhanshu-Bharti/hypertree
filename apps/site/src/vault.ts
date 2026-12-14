// Keeps the key on this device: the 32-byte seed is encrypted with a key derived from a passkey's PRF output
// (WebAuthn PRF -> HKDF-SHA256 -> AES-256-GCM, the public key as associated data). Only the ciphertext is stored; the
// seed exists in clear only on its way to the signing worker. The scheme is stateless, so the seed restores everything.

const STORE = 'quantum-sign:vault';
const INFO = new TextEncoder().encode('quantum-sign vault v1');
// What the passkey's PRF is evaluated on: fixed, so every unlock derives the same secret.
const PRF_INPUT = new TextEncoder().encode('quantum-sign vault v1: seed key');

// WebCrypto takes buffers backed by a plain ArrayBuffer; these copy into one.
type Bytes = Uint8Array<ArrayBuffer>;
const own = (b: Uint8Array): Bytes => new Uint8Array(b);

type Record = { credentialId: string; salt: string; iv: string; ciphertext: string; publicKey: string; uses: number };

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string): Bytes => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));

function read(): Record | null {
  try {
    const r = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    return r && typeof r.ciphertext === 'string' ? r : null;
  } catch {
    return null;
  }
}
const write = (r: Record) => localStorage.setItem(STORE, JSON.stringify(r));

export const supported = () => typeof PublicKeyCredential !== 'undefined' && !!navigator.credentials;

/** The saved key's public key and how many signatures it has made on this device, or null. */
export function saved(): { publicKey: string; uses: number } | null {
  const r = read();
  return r && { publicKey: r.publicKey, uses: r.uses };
}

export const forget = () => localStorage.removeItem(STORE);

/** Counts one signing request by the saved key: the scheme's limit counts requests, so the device keeps a tally. */
export function count(publicKey: Uint8Array): void {
  const r = read();
  if (r && r.publicKey === toHex(publicKey)) write({ ...r, uses: r.uses + 1 });
}

export class NoPrf extends Error {}

async function aesKey(prf: ArrayBuffer, salt: Bytes): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: INFO }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** The passkey's PRF output for an existing credential (asks the user to unlock it). */
async function prfOf(credentialId: Bytes): Promise<ArrayBuffer> {
  const got = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: 'public-key', id: credentialId }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: PRF_INPUT } } },
    },
  })) as PublicKeyCredential | null;
  const out = got?.getClientExtensionResults().prf?.results?.first;
  if (!out) throw new NoPrf();
  return out as ArrayBuffer;
}

/** Makes a passkey for this key and stores the seed encrypted under it. Throws NoPrf if the passkey can't encrypt. */
export async function save(seed: Uint8Array, publicKey: Uint8Array): Promise<void> {
  if (read()) throw new Error('a key is already kept on this device');
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { name: 'quantum-sign' },
      user: { id: random(16), name: 'quantum-sign key', displayName: 'quantum-sign key' },
      challenge: random(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      extensions: { prf: { eval: { first: PRF_INPUT } } },
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new NoPrf();
  const ext = cred.getClientExtensionResults().prf;
  if (!ext?.enabled) throw new NoPrf();
  const id = new Uint8Array(cred.rawId);
  // some authenticators only evaluate the PRF on get, not on create
  const prf = (ext.results?.first as ArrayBuffer | undefined) ?? (await prfOf(id));
  const salt = random(16);
  const iv = random(12);
  const key = await aesKey(prf, salt);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: own(publicKey) }, key, own(seed)));
  write({ credentialId: toHex(id), salt: toHex(salt), iv: toHex(iv), ciphertext: toHex(ciphertext), publicKey: toHex(publicKey), uses: 0 });
}

/** The saved seed, after the passkey unlocks it. Throws if there is none, or it doesn't decrypt. */
export async function unlock(): Promise<Uint8Array> {
  const r = read();
  if (!r) throw new Error('no saved key');
  const key = await aesKey(await prfOf(fromHex(r.credentialId)), fromHex(r.salt));
  const seed = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromHex(r.iv), additionalData: fromHex(r.publicKey) }, key, fromHex(r.ciphertext));
  return new Uint8Array(seed);
}
