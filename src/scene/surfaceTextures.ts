import * as THREE from 'three';

/**
 * Procedural PBR maps. Photorealism comes mostly from micro-surface detail:
 * a flat colour with no roughness or normal variation reads as plastic no
 * matter how good the lighting is. Everything here is generated on a canvas at
 * load — no texture downloads, and each map is a few hundred KB of GPU memory.
 */

const SIZE = 512;

function hash(x: number, y: number, seed: number) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

function valueNoise(x: number, y: number, seed: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  const u = smooth(xf);
  const v = smooth(yf);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x: number, y: number, seed: number, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + i * 131);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function canvas(size = SIZE) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return { c, ctx: c.getContext('2d')! };
}

function toTexture(c: HTMLCanvasElement, srgb: boolean) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Sobel-ish normal map from a height field. */
function normalFromHeight(size: number, height: Float32Array, strength: number) {
  const { c, ctx } = canvas(size);
  const img = ctx.createImageData(size, size);
  const at = (x: number, y: number) =>
    height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx;
      let ny = -dy;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      const i = (y * size + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz / len) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, false);
}

/** Grey map from a field, with optional contrast. */
function greyFromField(size: number, field: Float32Array, lo: number, hi: number) {
  const { c, ctx } = canvas(size);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.round((lo + field[i] * (hi - lo)) * 255);
    const o = i * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = v;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, false);
}

/**
 * Brushed aluminium: fine horizontal streaks (anisotropic noise) plus a dust
 * and fingerprint layer. Dust shows up in roughness, not colour, which is how
 * it reads as dust rather than dirt.
 */
export function brushedMetalMaps(size = SIZE) {
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const albedo = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // Stretched noise => brushed streaks along x. Keep the frequency LOW and
      // the octave count small: a near-Nyquist noise term aliases into glitter
      // rather than reading as a brushed finish. Roughness stays low so the
      // metal actually mirrors the studio softbox — a rough metal just looks
      // like matte plastic.
      const streak = fbm(x * 0.012, y * 0.9, 7, 2);
      const broad = fbm(x * 0.03, y * 0.03, 23, 3);
      const d = fbm(x * 0.9, y * 0.9, 41, 2);
      const dust = d > 0.88 ? (d - 0.88) / 0.12 : 0;

      height[i] = streak * 0.5 + broad * 0.2;
      rough[i] = 0.13 + streak * 0.1 + broad * 0.05 + dust * 0.3;
      albedo[i] = 0.86 + streak * 0.07 + broad * 0.05 - dust * 0.2;
    }
  }

  const { c, ctx } = canvas(size);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    const v = Math.max(0, Math.min(1, albedo[i]));
    img.data[o] = v * 236;
    img.data[o + 1] = v * 240;
    img.data[o + 2] = v * 246;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  return {
    map: toTexture(c, true),
    roughnessMap: greyFromField(size, rough, 0, 1),
    normalMap: normalFromHeight(size, height, 10),
  };
}

/**
 * Moulded ABS: a fine orange-peel texture and a faint flow-line waviness, the
 * two things that make injection-moulded plastic read as real.
 */
export function mouldedPlasticMaps(size = SIZE) {
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const peel = fbm(x * 0.28, y * 0.28, 3, 4);
      const flow = fbm(x * 0.012, y * 0.05, 19, 3);
      const d = fbm(x * 1.1, y * 1.1, 53, 2);
      const dust = d > 0.85 ? (d - 0.85) / 0.15 : 0;

      height[i] = peel * 0.75 + flow * 0.25;
      rough[i] = 0.3 + peel * 0.2 + flow * 0.08 + dust * 0.4;
    }
  }

  return {
    roughnessMap: greyFromField(size, rough, 0, 1),
    normalMap: normalFromHeight(size, height, 14),
  };
}

/** A very subtle roughness breakup for chrome, so highlights are not sterile. */
export function chromeRoughness(size = SIZE) {
  const rough = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      rough[i] = 0.04 + fbm(x * 0.05, y * 0.05, 71, 3) * 0.07;
    }
  }
  return greyFromField(size, rough, 0, 1);
}

/** Dispose a set of maps. */
export function disposeMaps(...maps: (THREE.Texture | undefined)[]) {
  for (const m of maps) m?.dispose();
}
