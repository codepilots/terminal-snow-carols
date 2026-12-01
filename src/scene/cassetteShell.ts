import * as THREE from 'three';

/**
 * Compact-cassette layout in scene units (1 unit = 10 mm). A real cassette is
 * 100 × 63.5 × 12 mm. +z is the FRONT edge (the head openings); −z is the back.
 *
 * The label texture, the window cut-out in the shell and the label's own window
 * are all derived from these numbers, so they cannot drift out of alignment.
 */
export const CAS = {
  W: 10,
  D: 6.35,
  T: 1.15,
  corner: 0.22,
  bevel: 0.045,
  /** through-window (both faces), centred on the reels */
  win: { x0: -4.3, x1: 4.3, z0: -1.72, z1: 1.52, r: 0.42 },
  /** paper label on each face */
  label: { x0: -4.78, x1: 4.78, z0: -3.0, z1: 2.42, r: 0.12 },
  /** corner screws at the back sit in notches in the label */
  backScrews: [
    [-4.52, -2.78],
    [4.52, -2.78],
  ] as [number, number][],
  frontScrews: [
    [-4.52, 2.8],
    [4.52, 2.8],
    [0, 2.86],
  ] as [number, number][],
  screwR: 0.12,
  notchR: 0.22,
  /** raised trapezoid along the front edge */
  trap: { zBack: 2.5, zFront: 3.175, halfBack: 2.55, halfFront: 3.25, h: 0.05 },
} as const;

export const CAS_LABEL_W = CAS.label.x1 - CAS.label.x0;
export const CAS_LABEL_D = CAS.label.z1 - CAS.label.z0;

function roundedRectPath(p: THREE.Path, x0: number, y0: number, x1: number, y1: number, r: number) {
  p.moveTo(x0 + r, y0);
  p.lineTo(x1 - r, y0);
  p.quadraticCurveTo(x1, y0, x1, y0 + r);
  p.lineTo(x1, y1 - r);
  p.quadraticCurveTo(x1, y1, x1 - r, y1);
  p.lineTo(x0 + r, y1);
  p.quadraticCurveTo(x0, y1, x0, y1 - r);
  p.lineTo(x0, y0 + r);
  p.quadraticCurveTo(x0, y0, x0 + r, y0);
}

/**
 * The shell: ONE bevelled solid with the window punched straight through, the
 * way a real cassette's two halves look once screwed together. A single solid
 * has no coplanar internal faces, so nothing can z-fight at its edges.
 *
 * Shape space is (x, z); the extrusion runs along +y after the rotation below.
 * The result is centred on y = 0.
 */
export function makeShellGeometry(): THREE.BufferGeometry {
  const { W, D, T, corner, bevel, win } = CAS;
  const outer = new THREE.Shape();
  // Shape y = −z so that after rotating −90° about x the front lands at +z.
  roundedRectPath(outer, -W / 2, -D / 2, W / 2, D / 2, corner);
  const hole = new THREE.Path();
  roundedRectPath(hole, win.x0, -win.z1, win.x1, -win.z0, win.r);
  outer.holes.push(hole);

  const depth = T - bevel * 2;
  const g = new THREE.ExtrudeGeometry(outer, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 3,
    curveSegments: 10,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -depth / 2, 0);
  g.computeVertexNormals();
  return g;
}

/** Window glazing: a flat rounded pane that fills the window on one face. */
export function makeWindowPaneGeometry(): THREE.BufferGeometry {
  const { win } = CAS;
  const s = new THREE.Shape();
  roundedRectPath(s, win.x0, -win.z1, win.x1, -win.z0, win.r);
  const g = new THREE.ShapeGeometry(s, 10);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** The raised trapezoid at the front edge of each face. */
export function makeTrapezoidGeometry(): THREE.BufferGeometry {
  const { trap } = CAS;
  const s = new THREE.Shape();
  s.moveTo(-trap.halfFront, -trap.zFront);
  s.lineTo(trap.halfFront, -trap.zFront);
  s.lineTo(trap.halfBack, -trap.zBack);
  s.lineTo(-trap.halfBack, -trap.zBack);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, {
    depth: trap.h,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelOffset: -0.015,
    bevelSegments: 2,
  });
  g.rotateX(-Math.PI / 2);
  return g;
}

/**
 * A reel hub: a white nylon ring with six drive teeth on its inside edge, the
 * part the deck's spindles turn. Built as a lathe-free extrusion so the teeth
 * are real geometry, not a texture.
 */
export function makeHubGeometry(outerR: number, innerR: number, height: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  const teeth = 6;
  const toothDepth = (outerR - innerR) * 0.55;
  const toothHalf = 0.16; // radians
  const steps = 96;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    // distance to the nearest tooth centre, in radians
    const k = (a * teeth) / (Math.PI * 2);
    const d = Math.abs(k - Math.round(k)) * ((Math.PI * 2) / teeth);
    const r = d < toothHalf ? innerR - toothDepth : innerR;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) hole.moveTo(x, y);
    else hole.lineTo(x, y);
  }
  s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: height - 0.04,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelOffset: -0.02,
    bevelSegments: 2,
    curveSegments: 48,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -(height - 0.04) / 2, 0);
  g.computeVertexNormals();
  return g;
}
