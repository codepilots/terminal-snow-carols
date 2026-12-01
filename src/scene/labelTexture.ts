import * as THREE from 'three';
import { album } from '../data/album';
import type { Side } from '../types';

const W = 1024;
const H = 650; // 10 : 6.35 — the real proportions of a compact cassette

// Window bounds in texture pixels. The reels are centred at z=0 with a maximum
// pack radius of 1.95 units, so the window must clear ±1.95 units vertically
// (= ±199px) and ±4.25 units horizontally (= ±435px).
const WIN = { x: 66, y: 108, w: W - 132, h: 434 };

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

function paper(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#efe7d6';
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 3000; i++) {
    ctx.fillStyle = i % 2 ? '#8b7f68' : '#fffaf0';
    ctx.fillRect(Math.random() * W, Math.random() * H, 2, 1);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#c9bda4';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, W - 28, H - 28);
}

/**
 * Concentric windings for the tape pack. A cylinder cap maps its UVs across the
 * disc, so rings drawn in the texture read as layers of wound tape.
 */
export function makeTapeTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#241c17';
  ctx.fillRect(0, 0, S, S);
  // Ring spacing well above one texel: near-Nyquist rings alias into a
  // shimmering sparkle instead of reading as wound tape.
  for (let r = 2; r < S / 2; r += 4) {
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    ctx.strokeStyle = r % 8 < 4 ? 'rgba(255,236,212,0.05)' : 'rgba(0,0,0,0.2)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Cassette label for one side. The window is punched out of the alpha channel
 * so the reels show through the shell, exactly like a real tape.
 */
export function makeLabelTexture(side: Side): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  paper(ctx);

  // ---- above the window: title + artist ---------------------------------
  ctx.textAlign = 'center';
  ctx.fillStyle = '#2b2a26';
  ctx.font = '600 48px Georgia, "Times New Roman", serif';
  ctx.fillText(album.title.toUpperCase(), W / 2, 74);
  ctx.font = '24px ui-monospace, Menlo, monospace';
  ctx.fillStyle = '#6b6353';
  ctx.fillText(album.artist, W / 2, 104);

  // ---- the window: punched through --------------------------------------
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  roundRect(ctx, WIN.x, WIN.y, WIN.w, WIN.h, 26);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#b9ac90';
  ctx.lineWidth = 4;
  roundRect(ctx, WIN.x, WIN.y, WIN.w, WIN.h, 26);
  ctx.stroke();

  // ---- below the window: side, subtitle, total --------------------------
  ctx.textAlign = 'left';
  ctx.fillStyle = '#2b2a26';
  ctx.font = '700 62px ui-monospace, Menlo, monospace';
  ctx.fillText(`SIDE ${side.id}`, 66, 596);
  ctx.font = '21px ui-monospace, Menlo, monospace';
  ctx.fillStyle = '#6b6353';
  ctx.fillText(side.subtitle.toUpperCase(), 66, 626);

  ctx.textAlign = 'right';
  ctx.font = '700 42px ui-monospace, Menlo, monospace';
  ctx.fillStyle = '#2b2a26';
  ctx.fillText(fmt(side.totalSeconds), W - 66, 596);
  ctx.font = '20px ui-monospace, Menlo, monospace';
  ctx.fillStyle = '#6b6353';
  ctx.fillText(`${side.tracks.length} TRACKS`, W - 66, 626);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Label for a transport key. Transparent background so the key's own material
 * still shows through, with the function name on top.
 */
export function makeKeyTexture(label: string): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const size = label.length > 5 ? 40 : label.length > 4 ? 48 : 58;
  ctx.font = `600 ${size}px ui-monospace, Menlo, monospace`;
  // The keys are light metal, so the label has to be DARK — light text on a
  // light key is invisible at the size these render on a phone.
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillText(label, S / 2 + 1.5, S / 2 + 2.5);
  ctx.fillStyle = '#20262e';
  ctx.fillText(label, S / 2, S / 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
