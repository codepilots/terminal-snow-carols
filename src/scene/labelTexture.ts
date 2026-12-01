import * as THREE from 'three';
import { album } from '../data/album';
import type { Side } from '../types';
import { CAS, CAS_LABEL_D, CAS_LABEL_W } from './cassetteShell';

// Label texture: 2048 px across the 95.6 mm label, ~21 px per mm. Text this
// size stays crisp at a 1080p+ canvas; the GPU mip chain handles phones.
const W = 2048;
const H = Math.round((W * CAS_LABEL_D) / CAS_LABEL_W);
const PX = W / CAS_LABEL_W; // texture pixels per scene unit

/** scene (x, z) on the label → texture pixel */
const tx = (x: number) => (x - CAS.label.x0) * PX;
const tz = (z: number) => (z - CAS.label.z0) * PX;

const SERIF = 'Georgia, "Times New Roman", serif';
const MONO = 'ui-monospace, "DejaVu Sans Mono", Menlo, monospace';
const SANS = '"Helvetica Neue", Helvetica, Arial, sans-serif';

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fmt(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Seeded PRNG so the paper grain is the same every load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Off-white label stock: low-contrast fibre grain, not salt-and-pepper. */
function paper(ctx: CanvasRenderingContext2D, seed: number) {
  ctx.fillStyle = '#ece4d2';
  ctx.fillRect(0, 0, W, H);
  const rand = rng(seed);
  // broad tonal drift, the way real paper is never one flat colour
  for (let i = 0; i < 18; i++) {
    const g = ctx.createRadialGradient(rand() * W, rand() * H, 0, rand() * W, rand() * H, 300 + rand() * 600);
    g.addColorStop(0, rand() > 0.5 ? 'rgba(255,250,238,0.10)' : 'rgba(170,150,115,0.07)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  // short fibres
  ctx.lineWidth = 1;
  for (let i = 0; i < 2600; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const a = rand() * Math.PI;
    const l = 3 + rand() * 9;
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(120,105,80,0.07)' : 'rgba(255,252,244,0.12)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.stroke();
  }
}

/**
 * Concentric windings for the tape pack. A cylinder cap maps its UVs across the
 * disc, so rings drawn here read as layers of wound tape: a dark oxide colour
 * with faint banding where the winding tension varied.
 */
export function makeTapeTexture(): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2a1e17';
  ctx.fillRect(0, 0, S, S);
  const rand = rng(11);
  // Bands several texels wide; near-Nyquist rings alias into sparkle.
  for (let r = 4; r < S / 2; r += 3 + rand() * 6) {
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    const v = rand();
    ctx.strokeStyle = v > 0.6 ? `rgba(120,92,70,${0.08 + rand() * 0.1})` : `rgba(0,0,0,${0.1 + rand() * 0.12})`;
    ctx.lineWidth = 1.5 + rand() * 2.5;
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Cassette label for one side. The window and the two back-corner screw
 * notches are punched out of the alpha channel, so the reels show through and
 * the screws sit in the paper's cut-outs, exactly like a real tape.
 */
export function makeLabelTexture(side: Side): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  paper(ctx, side.id === 'A' ? 3 : 5);

  const win = {
    x: tx(CAS.win.x0),
    y: tz(CAS.win.z0),
    w: (CAS.win.x1 - CAS.win.x0) * PX,
    h: (CAS.win.z1 - CAS.win.z0) * PX,
    r: CAS.win.r * PX,
  };

  // ---- colour band across the top, a 1980s chrome-tape look ---------------
  const bandY = 28;
  const bandH = win.y - 70;
  ctx.fillStyle = '#1b2a2a';
  ctx.fillRect(0, bandY, W, bandH);
  const stripes = ['#8dffb4', '#4fc78a', '#f2b45a', '#e07a4a'];
  stripes.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.fillRect(W - 520 + i * 92, bandY, 64, bandH);
  });
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f3ecdc';
  ctx.font = `600 ${Math.round(bandH * 0.42)}px ${SERIF}`;
  ctx.fillText(album.title.toUpperCase(), 60, bandY + bandH * 0.56);
  ctx.fillStyle = '#9fc9b5';
  ctx.font = `500 ${Math.round(bandH * 0.2)}px ${MONO}`;
  ctx.fillText(album.artist.toUpperCase(), 62, bandY + bandH * 0.86);

  // big side letter in the band, the most legible thing on a real label
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1b2a2a';
  ctx.font = `800 ${Math.round(bandH * 0.62)}px ${SANS}`;
  ctx.fillText(side.id, W - 520 + 92 * 1.5 + 32, bandY + bandH * 0.74);

  // ---- ruled write-in lines below the window ------------------------------
  const below = win.y + win.h;
  // The second line shares its height with the right-aligned small print
  // under the running time, so it stops short of it. At full width the track
  // list and the ruling ran into "… · NR OFF · TYPE II".
  ctx.font = `500 26px ${MONO}`;
  const smallPrint = `${side.subtitle.toUpperCase()} · NR OFF · TYPE II`;
  const line2End = W - 60 - ctx.measureText(smallPrint).width - 48;
  ctx.strokeStyle = 'rgba(80,70,52,0.35)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 2; i++) {
    const y = below + 70 + i * 62;
    ctx.beginPath();
    ctx.moveTo(470, y);
    ctx.lineTo(i === 0 ? W - 460 : Math.min(W - 460, line2End), y);
    ctx.stroke();
  }
  // the track list, "written" on the lines in the label's own ink
  ctx.textAlign = 'left';
  ctx.fillStyle = '#28323e';
  ctx.font = `italic 34px ${SERIF}`;
  const titles = side.tracks
    .map((n) => album.tracks.find((t) => t.n === n)?.title)
    .filter(Boolean) as string[];
  const half = Math.ceil(titles.length / 2);
  ctx.fillText(titles.slice(0, half).join(' · '), 476, below + 62, W - 950);
  ctx.fillText(titles.slice(half).join(' · '), 476, below + 124, Math.min(W - 950, line2End - 6 - 476));

  ctx.fillStyle = '#2b2a26';
  ctx.font = `800 92px ${SANS}`;
  ctx.fillText(`SIDE ${side.id}`, 60, below + 128);
  ctx.textAlign = 'right';
  ctx.font = `700 64px ${MONO}`;
  ctx.fillText(fmt(side.totalSeconds), W - 60, below + 96);
  ctx.font = `500 26px ${MONO}`;
  ctx.fillStyle = '#6b6353';
  ctx.fillText(smallPrint, W - 60, below + 134);

  // ---- window: printed frame, then punched through ------------------------
  ctx.strokeStyle = '#1b2a2a';
  ctx.lineWidth = 10;
  roundRect(ctx, win.x - 10, win.y - 10, win.w + 20, win.h + 20, win.r + 10);
  ctx.stroke();
  // tick marks above the window, the tape-position scale on real labels
  ctx.fillStyle = '#1b2a2a';
  for (let i = 0; i <= 10; i++) {
    const x = win.x + win.r + ((win.w - win.r * 2) * i) / 10;
    const h = i % 5 === 0 ? 26 : 14;
    ctx.fillRect(x - 2, win.y - 16 - h, 4, h);
  }

  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  roundRect(ctx, win.x, win.y, win.w, win.h, win.r);
  ctx.fill();
  for (const [x, z] of CAS.backScrews) {
    ctx.beginPath();
    ctx.arc(tx(x), tz(z), CAS.notchR * PX, 0, Math.PI * 2);
    ctx.fill();
  }
  // rounded label corners: erase the four corner slivers outside the radius
  const r = CAS.label.r * PX;
  for (const [cx, cy, ox, oy] of [
    [r, r, 0, 0],
    [W - r, r, W - r, 0],
    [r, H - r, 0, H - r],
    [W - r, H - r, W - r, H - r],
  ]) {
    ctx.beginPath();
    ctx.rect(ox, oy, r, r);
    ctx.arc(cx, cy, r, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  return tex;
}

/**
 * Printed legend for a transport key: the function's symbol, large, with its
 * name underneath, in dark ink with a light lower-edge highlight so it reads as
 * cut into the cap rather than floating. At phone size a key face is only
 * ~40 CSS px across, so a word alone shrank to ~4 px letters; the symbol is
 * what a real deck relies on and stays readable at that size. Symbols are
 * drawn as paths, not font glyphs, so they don't depend on the device having
 * the media-control characters.
 */
export function makeKeyTexture(label: string): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  const ink = '#07090b';
  const emboss = 'rgba(255,255,255,0.35)';
  const draw = (dy: number) => {
    drawKeySymbol(ctx, label, S / 2, 190 + dy, 150);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // fit the word to 84% of the face width, capped so short words don't balloon
    let size = 128;
    ctx.font = `800 ${size}px ${SANS}`;
    const w = ctx.measureText(label).width;
    if (w > S * 0.84) size = Math.floor((size * S * 0.84) / w);
    ctx.font = `800 ${size}px ${SANS}`;
    ctx.fillText(label, S / 2, 392 + dy);
  };
  ctx.fillStyle = emboss;
  draw(5);
  ctx.fillStyle = ink;
  draw(0);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/** Builds (but does not fill) the path for a key's symbol, centred on cx, cy. */
function drawKeySymbol(ctx: CanvasRenderingContext2D, label: string, cx: number, cy: number, h: number) {
  const half = h / 2;
  const tri = (x0: number, dir: 1 | -1, w: number) => {
    // a play-style triangle whose flat side is at x0, pointing in `dir`
    ctx.moveTo(x0, cy - half);
    ctx.lineTo(x0 + dir * w, cy);
    ctx.lineTo(x0, cy + half);
    ctx.closePath();
  };
  ctx.beginPath();
  switch (label) {
    case 'PLAY':
      tri(cx - h * 0.42, 1, h * 0.86);
      break;
    case 'FF':
      tri(cx - h * 0.72, 1, h * 0.72);
      tri(cx, 1, h * 0.72);
      break;
    case 'REW':
      tri(cx + h * 0.72, -1, h * 0.72);
      tri(cx, -1, h * 0.72);
      break;
    case 'STOP':
      ctx.rect(cx - half * 0.92, cy - half * 0.92, h * 0.92, h * 0.92);
      break;
    case 'EJECT': {
      const w = h * 1.1;
      ctx.moveTo(cx - w / 2, cy + half * 0.18);
      ctx.lineTo(cx, cy - half);
      ctx.lineTo(cx + w / 2, cy + half * 0.18);
      ctx.closePath();
      ctx.rect(cx - w / 2, cy + half * 0.46, w, half * 0.42);
      break;
    }
    case 'FLIP': {
      // two arrows, one up and one down, side by side
      const aw = h * 0.5;
      const stem = h * 0.16;
      for (const [x, up] of [[cx - aw * 0.62, true], [cx + aw * 0.62, false]] as const) {
        const s = up ? -1 : 1;
        const tip = cy + s * half;
        const base = cy + s * (half - aw * 0.75);
        ctx.moveTo(x, tip);
        ctx.lineTo(x + aw / 2, base);
        ctx.lineTo(x + stem / 2, base);
        ctx.lineTo(x + stem / 2, cy - s * half);
        ctx.lineTo(x - stem / 2, cy - s * half);
        ctx.lineTo(x - stem / 2, base);
        ctx.lineTo(x - aw / 2, base);
        ctx.closePath();
      }
      break;
    }
    default:
      break;
  }
}

/** Printed legend for the deck's top plate (brand, model, small print). */
export function makeBadgeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1d232b';
  ctx.font = `800 104px ${SANS}`;
  ctx.fillText('TERMINAL SNOW', 8, 128);
  const w = ctx.measureText('TERMINAL SNOW').width;
  ctx.font = `500 58px ${SANS}`;
  ctx.fillStyle = '#39424d';
  ctx.fillText('TS-1225  STEREO CASSETTE DECK', w + 60, 140);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}
