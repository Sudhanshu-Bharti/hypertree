// The signature map: one cell per byte, the same cell size for ECDSA's 65 bytes and leanSPHINCS's 5,646, so the
// picture is the true ratio. Regions follow the signature's real layout (ethereum/lean-sphincs, Spec.lean).
export const REGIONS = [
  { name: 'Randomizer R', bytes: 18 },
  { name: 'FORS, 16 trees', bytes: 3168 },
  { name: 'Layer 0', bytes: 742 },
  { name: 'Layer 1', bytes: 742 },
  { name: 'Layer 2, top', bytes: 976 },
] as const;
const ECDSA_BYTES = 65;
const CELL = 7;
const PITCH = 8;

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const oklch = (value: string) => value.match(/oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)/)?.slice(1).map(Number) ?? [70, 0.1, 245];

interface Row { canvas: HTMLCanvasElement; offset: number; bytes: number; label: string; ecdsa: boolean }

export function mountMap(root: HTMLElement, readout: HTMLOutputElement) {
  const rows: Row[] = [];
  let signature: Uint8Array | null = null;
  let offset = 0;
  const specs = [{ name: 'ECDSA, today', bytes: ECDSA_BYTES, ecdsa: true }, ...REGIONS.map((r) => ({ ...r, ecdsa: false }))];
  specs.forEach((spec, i) => {
    const row = document.createElement('div');
    row.className = 'map-row';
    row.style.setProperty('--i', String(i));
    const label = document.createElement('p');
    label.className = 'map-label';
    label.innerHTML = `<span>${spec.name}</span><span class="measured">${spec.bytes.toLocaleString('en-US')}&nbsp;B</span>`;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    row.append(label, canvas);
    root.append(row);
    rows.push({ canvas, offset: spec.ecdsa ? -1 : offset, bytes: spec.bytes, label: spec.name, ecdsa: spec.ecdsa });
    if (!spec.ecdsa) offset += spec.bytes;
  });

  function draw() {
    const [cl, cc, ch] = oklch(token('--color-cool'));
    const empty = token('--color-rule');
    const ecdsa = token('--color-muted');
    const dpr = window.devicePixelRatio || 1;
    for (const r of rows) {
      const width = r.canvas.parentElement!.clientWidth - (r.canvas.offsetLeft - r.canvas.parentElement!.offsetLeft);
      const cols = Math.max(8, Math.floor(width / PITCH));
      const lines = Math.ceil(r.bytes / cols);
      r.canvas.style.width = `${cols * PITCH}px`;
      r.canvas.style.height = `${lines * PITCH}px`;
      r.canvas.width = cols * PITCH * dpr;
      r.canvas.height = lines * PITCH * dpr;
      r.canvas.dataset.cols = String(cols);
      const g = r.canvas.getContext('2d')!;
      g.scale(dpr, dpr);
      for (let i = 0; i < r.bytes; i++) {
        const b = r.ecdsa || !signature ? -1 : signature[r.offset + i];
        g.fillStyle = r.ecdsa ? ecdsa : b < 0 ? empty : `oklch(${30 + (b / 255) * (cl - 20)}% ${cc} ${ch})`;
        g.fillRect((i % cols) * PITCH, Math.floor(i / cols) * PITCH, CELL, CELL);
      }
    }
  }

  for (const r of rows) {
    r.canvas.addEventListener('pointermove', (e) => {
      const cols = Number(r.canvas.dataset.cols);
      const box = r.canvas.getBoundingClientRect();
      const i = Math.floor((e.clientY - box.top) / PITCH) * cols + Math.floor((e.clientX - box.left) / PITCH);
      if (i < 0 || i >= r.bytes) return;
      if (r.ecdsa) readout.value = `ECDSA byte ${i + 1} of 65`;
      else {
        const at = r.offset + i;
        const value = signature ? `, 0x${signature[at].toString(16).padStart(2, '0')}` : '';
        readout.value = `Byte ${(at + 1).toLocaleString('en-US')} of 5,646, ${r.label}${value}`;
      }
    });
  }

  let lastWidth = -1;
  new ResizeObserver(() => {
    if (root.clientWidth === lastWidth) return; // drawing changes height only; redraw on width changes
    lastWidth = root.clientWidth;
    requestAnimationFrame(draw);
  }).observe(root);
  return {
    setSignature(sig: Uint8Array | null) {
      signature = sig;
      root.classList.remove('is-fresh');
      void root.offsetWidth; // restart the one ink-on
      if (sig) root.classList.add('is-fresh');
      draw();
    },
  };
}
