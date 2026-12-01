import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { album } from '../data/album';
import { makeKeyTexture, makeLabelTexture, makeTapeTexture } from './labelTexture';
import type { TapeDeck } from '../audio/useTapeDeck';

// ---- cassette geometry (1 unit = 10mm; a real cassette is 100 × 63.5 × 12) --
const SHELL_W = 10;
const SHELL_D = 6.35;
const SHELL_T = 1.15;
const WALL_T = 0.22;
// The walls stop just short of the label planes and just inside the label
// edges. Coplanar faces z-fight, which shows up as a flickering outline.
const WALL_H = SHELL_T - 0.05;
const WALL_INSET = 0.03;
const REEL_X = 2.3;
const HUB_R = 0.62;
const PACK_R_MAX = 1.95;
const TAPE_SPEED = 2.2; // units per second — constant linear tape speed

// ---- deck geometry ---------------------------------------------------------
const DECK_W = 20;
const DECK_D = 13;
const DECK_H = 3.2;
const WELL_W = 11.4;
const WELL_D = 7.8;
const WELL_DEPTH = 1.3;
const CASSETTE_IN_Y = -0.45;
// Out of the deck the cassette is offset to the right and tipped well over.
// Hovering flat directly above the well reads as an open LID, not a separate
// tape — it needs to sit apart from the deck and at an obvious angle.
const CASSETTE_OUT_X = 1.9;
const CASSETTE_OUT_Y = 4.5;
const CASSETTE_OUT_Z = 2.7;
const CASSETTE_OUT_TILT = -0.62;
const CASSETTE_OUT_ROLL = 0.22;

const BOX_X = DECK_W / 2 + 0.6;
const BOX_Z = DECK_D / 2 + 0.6;
const BOX_BOTTOM = -DECK_H - WELL_DEPTH - 0.4;

/** What the camera keeps in frame with the tape loaded... */
const FIT_BOX_IN = new THREE.Box3(
  new THREE.Vector3(-BOX_X, BOX_BOTTOM, -BOX_Z),
  new THREE.Vector3(BOX_X, 0.6, BOX_Z)
);
/** ...and with the cassette floating above the deck, which needs more room. */
const FIT_BOX_OUT = new THREE.Box3(
  new THREE.Vector3(-BOX_X, BOX_BOTTOM, -BOX_Z),
  new THREE.Vector3(BOX_X, CASSETTE_OUT_Y + 1.6, BOX_Z)
);

const pluck = (p: number) => Math.max(0, Math.min(1, p));

/** Tape pack radius for a given wound fraction — area is conserved. */
function packRadius(fraction: number) {
  const f = pluck(fraction);
  return Math.sqrt(HUB_R * HUB_R + f * (PACK_R_MAX * PACK_R_MAX - HUB_R * HUB_R));
}

/**
 * Keeps the deck in frame at ANY viewport aspect, and re-frames as the cassette
 * comes and goes. A fixed camera distance fits a landscape desktop and crops
 * the deck on a portrait phone, so the distance is derived from the real
 * projected bounds: binary-search the smallest distance at which every corner
 * of the scene box projects inside the frustum. Both the loaded and the
 * unloaded framing are solved, and the camera eases between them.
 */
function FitCamera({ cassetteIn }: { cassetteIn: boolean }) {
  const { camera, size } = useThree();
  const dir = useMemo(() => new THREE.Vector3(0, 0.7576, 0.6531).normalize(), []);
  const plan = useRef<{ inD: number; outD: number; inC: THREE.Vector3; outC: THREE.Vector3 } | null>(null);
  const cur = useRef<{ d: number; c: THREE.Vector3 } | null>(null);
  const inRef = useRef(cassetteIn);
  inRef.current = cassetteIn;

  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.aspect = Math.max(0.2, size.width / size.height);
    cam.updateProjectionMatrix();

    const solve = (box: THREE.Box3) => {
      const centre = box.getCenter(new THREE.Vector3());
      const corners: THREE.Vector3[] = [];
      for (const x of [box.min.x, box.max.x])
        for (const y of [box.min.y, box.max.y])
          for (const z of [box.min.z, box.max.z])
            corners.push(new THREE.Vector3(x, y, z));
      const m = new THREE.Matrix4();
      const p = new THREE.Vector3();
      const fits = (dist: number) => {
        cam.position.copy(dir).multiplyScalar(dist).add(centre);
        cam.lookAt(centre);
        cam.updateMatrixWorld();
        m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        for (const k of corners) {
          p.copy(k).applyMatrix4(m);
          if (Math.abs(p.x) > 0.95 || Math.abs(p.y) > 0.95) return false;
        }
        return true;
      };
      let lo = 6;
      let hi = 40;
      while (!fits(hi) && hi < 400) hi *= 1.6;
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) hi = mid;
        else lo = mid;
      }
      return { dist: hi, centre };
    };

    const a = solve(FIT_BOX_IN);
    const b = solve(FIT_BOX_OUT);
    plan.current = { inD: a.dist, outD: b.dist, inC: a.centre, outC: b.centre };
    cur.current = null;
  }, [camera, size, dir]);

  useFrame((_, dt) => {
    const p = plan.current;
    if (!p) return;
    const wantD = inRef.current ? p.inD : p.outD;
    const wantC = inRef.current ? p.inC : p.outC;
    if (!cur.current) cur.current = { d: wantD, c: wantC.clone() };
    const k = Math.min(1, dt * 2.4);
    cur.current.d += (wantD - cur.current.d) * k;
    cur.current.c.lerp(wantC, k);
    const cam = camera as THREE.PerspectiveCamera;
    cam.position.copy(dir).multiplyScalar(cur.current.d).add(cur.current.c);
    cam.lookAt(cur.current.c);
  });

  return null;
}

interface ReelProps {
  x: number;
  packRef: React.MutableRefObject<THREE.Mesh | null>;
  spinRef: React.MutableRefObject<THREE.Group | null>;
}

function Reel({ x, packRef, spinRef }: ReelProps) {
  const teeth = useMemo(() => Array.from({ length: 6 }, (_, i) => (i / 6) * Math.PI * 2), []);
  const tape = useMemo(() => makeTapeTexture(), []);
  useEffect(() => () => tape.dispose(), [tape]);
  return (
    <group position={[x, 0, 0]}>
      <mesh ref={packRef} castShadow>
        <cylinderGeometry args={[1, 1, 0.5, 64]} />
        <meshStandardMaterial map={tape} color="#9c8d80" roughness={0.72} metalness={0.1} />
      </mesh>
      <group ref={spinRef}>
        <mesh position={[0, 0.06, 0]} castShadow>
          <cylinderGeometry args={[HUB_R, HUB_R, 0.7, 32]} />
          <meshStandardMaterial color="#f1ebde" roughness={0.34} metalness={0.06} />
        </mesh>
        {teeth.map((a, i) => (
          <mesh key={i} position={[Math.cos(a) * 0.38, 0.26, Math.sin(a) * 0.38]} rotation={[0, -a, 0]}>
            <boxGeometry args={[0.26, 0.1, 0.11]} />
            <meshStandardMaterial color="#d8cfbc" roughness={0.45} />
          </mesh>
        ))}
        <mesh position={[0, 0.3, 0]}>
          <cylinderGeometry args={[0.17, 0.17, 0.09, 24]} />
          <meshStandardMaterial color="#8f8677" roughness={0.5} metalness={0.35} />
        </mesh>
      </group>
    </group>
  );
}

/** The cassette: side walls plus a label on each face, and two reels. */
function Cassette({
  fractionRef,
  playing,
  sideIndex,
  flipped,
}: {
  fractionRef: React.MutableRefObject<number>;
  playing: boolean;
  sideIndex: number;
  flipped: boolean;
}) {
  const packA = useRef<THREE.Mesh>(null);
  const packB = useRef<THREE.Mesh>(null);
  const spinA = useRef<THREE.Group>(null);
  const spinB = useRef<THREE.Group>(null);

  const labelA = useMemo(() => makeLabelTexture(album.sides[0]), []);
  const labelB = useMemo(() => makeLabelTexture(album.sides[1]), []);
  useEffect(
    () => () => {
      labelA.dispose();
      labelB.dispose();
    },
    [labelA, labelB]
  );

  // on side B the tape runs the other way: the right reel becomes the supply
  const leftIsSupply = sideIndex === 0;
  const direction: 1 | -1 = sideIndex === 0 ? -1 : 1;

  useFrame((_, dt) => {
    const p = pluck(fractionRef.current);
    const rSupply = packRadius(1 - p);
    const rTake = packRadius(p);
    const lr = leftIsSupply ? rSupply : rTake;
    const rr = leftIsSupply ? rTake : rSupply;
    if (packA.current) packA.current.scale.set(lr, 1, lr);
    if (packB.current) packB.current.scale.set(rr, 1, rr);
    if (playing) {
      const step = Math.min(dt, 0.05);
      if (spinA.current) spinA.current.rotation.y += direction * (TAPE_SPEED / lr) * step;
      if (spinB.current) spinB.current.rotation.y += direction * (TAPE_SPEED / rr) * step;
    }
  });

  const shell = (
    <meshStandardMaterial color="#5b626d" roughness={0.3} metalness={0.3} />
  );

  const wall = (pos: [number, number, number], size: [number, number, number]) => (
    <mesh position={pos} castShadow receiveShadow>
      <boxGeometry args={size} />
      {shell}
    </mesh>
  );

  return (
    <group rotation={[flipped ? Math.PI : 0, 0, 0]}>
      {/* Walls sit inside the label edges and stop short of the label planes —
          coplanar surfaces here z-fight and flicker. */}
      {wall([0, 0, -SHELL_D / 2 + WALL_T / 2 + WALL_INSET], [SHELL_W - WALL_INSET * 2, WALL_H, WALL_T])}
      {wall([0, 0, SHELL_D / 2 - WALL_T / 2 - WALL_INSET], [SHELL_W - WALL_INSET * 2, WALL_H, WALL_T])}
      {wall([-SHELL_W / 2 + WALL_T / 2 + WALL_INSET, 0, 0], [WALL_T, WALL_H, SHELL_D - WALL_INSET * 2])}
      {wall([SHELL_W / 2 - WALL_T / 2 - WALL_INSET, 0, 0], [WALL_T, WALL_H, SHELL_D - WALL_INSET * 2])}

      <Reel x={-REEL_X} packRef={packA} spinRef={spinA} />
      <Reel x={REEL_X} packRef={packB} spinRef={spinB} />

      {/* The tape path. Real tape leaves the supply pack, runs along the front
          edge past the head, and onto the take-up pack — the guides it runs
          over are fixed, so this does not move as the packs change size. Sits
          just inside the label window, or it is hidden under the label. */}
      <mesh position={[0, -0.02, 2.04]} castShadow>
        <boxGeometry args={[8.6, 0.09, 0.16]} />
        <meshStandardMaterial color="#6a5a4c" roughness={0.42} metalness={0.15} />
      </mesh>
      {[-4.3, 4.3].map((x) => (
        <mesh key={x} position={[x, 0, 2.04]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.16, 0.16, 0.34, 20]} />
          <meshStandardMaterial color="#b9b1a1" roughness={0.4} metalness={0.4} />
        </mesh>
      ))}

      {/* labels: side A face up, side B face down — no plate behind them, so
          flipping the tape reveals the other label rather than a blank face */}
      <mesh position={[0, SHELL_T / 2, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[SHELL_W, SHELL_D]} />
        <meshStandardMaterial map={labelA} transparent alphaTest={0.5} roughness={0.78} />
      </mesh>
      <mesh position={[0, -SHELL_T / 2, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[SHELL_W, SHELL_D]} />
        <meshStandardMaterial map={labelB} transparent alphaTest={0.5} roughness={0.78} />
      </mesh>
    </group>
  );
}

/** A chunky transport key, labelled, depressing when active. */
function TransportKey({
  x,
  label,
  active,
  accent,
  onPress,
}: {
  x: number;
  label: string;
  active: boolean;
  accent?: boolean;
  onPress: () => void;
}) {
  const ref = useRef<THREE.Group>(null);
  const tex = useMemo(() => makeKeyTexture(label), [label]);
  useEffect(() => () => tex.dispose(), [tex]);

  useFrame((_, dt) => {
    if (!ref.current) return;
    const target = active ? -0.16 : 0;
    ref.current.position.y += (target - ref.current.position.y) * Math.min(1, dt * 14);
  });

  return (
    <group position={[x, 0, 0]}>
      <group
        ref={ref}
        onClick={(e) => {
          e.stopPropagation();
          onPress();
        }}
        onPointerOver={() => {
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
        }}
      >
        <RoundedBox args={[1.7, 0.36, 1.7]} radius={0.08} smoothness={4} castShadow>
          <meshStandardMaterial
            color={accent ? '#d2dae4' : '#9aa3af'}
            roughness={0.3}
            metalness={0.62}
            emissive={active ? '#8dffb4' : '#000000'}
            emissiveIntensity={active ? 0.22 : 0}
          />
        </RoundedBox>
        {/* the key's function, on its face */}
        <mesh position={[0, 0.187, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.5, 1.5]} />
          <meshBasicMaterial map={tex} transparent depthWrite={false} />
        </mesh>
        {/* active indicator bar at the base of the key */}
        <mesh position={[0, 0.02, 0.98]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.2, 0.12]} />
          <meshBasicMaterial color={active ? '#8dffb4' : '#3a4048'} />
        </mesh>
      </group>
    </group>
  );
}

/** Mechanical 4-digit counter, drawn to a canvas texture. */
function Counter({ elapsedRef }: { elapsedRef: React.MutableRefObject<number> }) {
  const { texture, canvas, ctx } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const context = c.getContext('2d')!;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return { texture: t, canvas: c, ctx: context };
  }, []);

  const last = useRef(-1);
  useFrame(() => {
    const secs = Math.floor(elapsedRef.current);
    if (secs === last.current) return;
    last.current = secs;
    ctx.fillStyle = '#14181e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const text = `${String(Math.floor(secs / 60)).padStart(2, '0')}${String(secs % 60).padStart(2, '0')}`;
    ctx.font = '700 88px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 4; i++) {
      const x = 64 + i * 128;
      ctx.fillStyle = '#0a0d11';
      ctx.fillRect(x - 58, 12, 116, 104);
      ctx.fillStyle = '#dfe6ee';
      ctx.fillText(text[i], x, 68);
    }
    texture.needsUpdate = true;
  });

  return (
    <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[4.4, 1.1]} />
      <meshBasicMaterial map={texture} />
    </mesh>
  );
}

/** Decorative level meter that bounces while the tape runs. */
function VuMeters({ playing }: { playing: boolean }) {
  const bars = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!bars.current) return;
    const t = state.clock.elapsedTime;
    const level = playing ? 0.35 + 0.55 * Math.abs(Math.sin(t * 2.1) * Math.sin(t * 5.3)) : 0.05;
    bars.current.children.forEach((child, i) => {
      const jitter = playing ? 0.85 + 0.3 * Math.abs(Math.sin(t * 7 + i)) : 1;
      child.scale.y = Math.max(0.02, level * jitter);
    });
  });
  return (
    <group position={[0, 0.02, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.6, 1.5]} />
        <meshBasicMaterial color="#0d1117" />
      </mesh>
      <group ref={bars} position={[0, 0.012, 0]}>
        {[-1.6, -1.1, -0.6, -0.1, 0.4, 0.9, 1.4, 1.9].map((x, i) => (
          <mesh key={i} position={[x, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.22, 1.2]} />
            <meshBasicMaterial color={i > 5 ? '#ffc36b' : '#8dffb4'} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

export interface DeckProps {
  deck: TapeDeck;
  cassetteIn: boolean;
  flipped: boolean;
  onTransport: (name: 'play' | 'stop' | 'eject' | 'flip') => void;
  elapsedRef: React.MutableRefObject<number>;
}

function Scene({ deck, cassetteIn, flipped, onTransport, elapsedRef }: DeckProps) {
  const cassette = useRef<THREE.Group>(null);
  const playing = deck.status === 'playing';

  // out of the deck the cassette hovers above and to the right, tipped over;
  // inserting it brings it in, levels it, and lowers it into the well
  useFrame((state, dt) => {
    if (!cassette.current) return;
    const bob = cassetteIn ? 0 : Math.sin(state.clock.elapsedTime * 1.4) * 0.14;
    const targetX = cassetteIn ? 0 : CASSETTE_OUT_X;
    const targetY = (cassetteIn ? CASSETTE_IN_Y : CASSETTE_OUT_Y) + bob;
    const targetZ = cassetteIn ? 0 : CASSETTE_OUT_Z;
    const targetRX = cassetteIn ? 0 : CASSETTE_OUT_TILT;
    const targetRZ = cassetteIn ? 0 : CASSETTE_OUT_ROLL;
    const k = Math.min(1, dt * 3.4);
    const g = cassette.current;
    g.position.x += (targetX - g.position.x) * k;
    g.position.y += (targetY - g.position.y) * k;
    g.position.z += (targetZ - g.position.z) * k;
    g.rotation.x += (targetRX - g.rotation.x) * k;
    g.rotation.z += (targetRZ - g.rotation.z) * k;
  });

  const sideWall = (DECK_W - WELL_W) / 2;
  const frontWall = (DECK_D - WELL_D) / 2;

  return (
    <>
      <ambientLight intensity={0.45} />
      <directionalLight
        position={[7, 14, 9]}
        intensity={2.2}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0006}
      >
        <orthographicCamera attach="shadow-camera" args={[-18, 18, 18, -18, 1, 46]} />
      </directionalLight>
      <directionalLight position={[-9, 7, -7]} intensity={0.5} />
      <pointLight position={[0, 6, 5]} intensity={24} color="#8dffb4" distance={22} />

      {/* studio-ish reflections without fetching an HDRI */}
      <Environment resolution={256}>
        <Lightformer intensity={2.6} position={[0, 9, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[24, 24, 1]} />
        <Lightformer intensity={1.2} position={[-10, 4, 7]} rotation={[0, Math.PI / 3, 0]} scale={[11, 11, 1]} />
        <Lightformer intensity={1.0} position={[10, 4, -7]} rotation={[0, -Math.PI / 3, 0]} scale={[11, 11, 1]} />
        <Lightformer intensity={0.7} position={[0, -7, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[24, 24, 1]} />
      </Environment>

      {/* deck body */}
      <RoundedBox
        args={[DECK_W, DECK_H, DECK_D]}
        radius={0.32}
        smoothness={5}
        position={[0, -DECK_H / 2 - WELL_DEPTH, 0]}
        receiveShadow
        castShadow
      >
        <meshStandardMaterial color="#242a33" roughness={0.46} metalness={0.58} />
      </RoundedBox>

      {/* well walls — a rim, so the cassette drops into a real recess */}
      {[
        { pos: [-(DECK_W + WELL_W) / 4, -WELL_DEPTH / 2, 0], size: [sideWall, WELL_DEPTH, DECK_D] },
        { pos: [(DECK_W + WELL_W) / 4, -WELL_DEPTH / 2, 0], size: [sideWall, WELL_DEPTH, DECK_D] },
        { pos: [0, -WELL_DEPTH / 2, -(DECK_D + WELL_D) / 4], size: [WELL_W, WELL_DEPTH, frontWall] },
        { pos: [0, -WELL_DEPTH / 2, (DECK_D + WELL_D) / 4], size: [WELL_W, WELL_DEPTH, frontWall] },
      ].map((w, i) => (
        <RoundedBox
          key={i}
          args={w.size as [number, number, number]}
          radius={0.07}
          smoothness={3}
          position={w.pos as [number, number, number]}
          receiveShadow
          castShadow
        >
          <meshStandardMaterial color="#2d343f" roughness={0.42} metalness={0.52} />
        </RoundedBox>
      ))}

      {/* well floor */}
      <mesh position={[0, -WELL_DEPTH + 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[WELL_W, WELL_D]} />
        <meshStandardMaterial color="#12171d" roughness={0.8} metalness={0.2} />
      </mesh>

      {/* chrome rim around the well mouth — a frame, never a slab across the
          opening, or it would hide the reels */}
      {[
        { pos: [0, 0.02, -(WELL_D / 2 + 0.17)], size: [WELL_W + 0.8, 0.07, 0.34] },
        { pos: [0, 0.02, WELL_D / 2 + 0.17], size: [WELL_W + 0.8, 0.07, 0.34] },
        { pos: [-(WELL_W / 2 + 0.17), 0.02, 0], size: [0.34, 0.07, WELL_D] },
        { pos: [WELL_W / 2 + 0.17, 0.02, 0], size: [0.34, 0.07, WELL_D] },
      ].map((b, i) => (
        <mesh key={i} position={b.pos as [number, number, number]} castShadow>
          <boxGeometry args={b.size as [number, number, number]} />
          <meshStandardMaterial color="#8f98a3" roughness={0.22} metalness={0.95} />
        </mesh>
      ))}

      {/* back strip: counter + level meter */}
      <group position={[0, 0.02, -(WELL_D / 2 + frontWall / 2)]}>
        <group position={[-5.4, 0, 0]}>
          <Counter elapsedRef={elapsedRef} />
        </group>
        <group position={[4.2, 0, 0]}>
          <VuMeters playing={playing} />
        </group>
      </group>

      {/* front strip: transport keys */}
      <group position={[0, 0.26, WELL_D / 2 + frontWall / 2]}>
        {[
          { label: 'REW', x: -5.6, active: false, onPress: () => deck.prev() },
          { label: 'PLAY', x: -3.3, active: playing, accent: true, onPress: () => onTransport('play') },
          { label: 'FF', x: -1.0, active: false, onPress: () => deck.next() },
          { label: 'STOP', x: 1.4, active: deck.status === 'stopped', onPress: () => onTransport('stop') },
          { label: 'EJECT', x: 3.9, active: !cassetteIn, onPress: () => onTransport('eject') },
          { label: 'FLIP', x: 6.2, active: flipped, onPress: () => onTransport('flip') },
        ].map((k) => (
          <TransportKey
            key={k.label}
            x={k.x}
            label={k.label}
            active={k.active}
            accent={k.accent}
            onPress={k.onPress}
          />
        ))}
      </group>

      {/* the cassette */}
      <group ref={cassette} position={[CASSETTE_OUT_X, CASSETTE_OUT_Y, CASSETTE_OUT_Z]}>
        <Cassette
          fractionRef={deck.fractionRef}
          playing={playing && cassetteIn}
          sideIndex={deck.sideIndex}
          flipped={flipped}
        />
      </group>

      {/* no ContactShadows: the deck floats in a starfield with no ground under
          it, so a contact patch reads as a clipped artifact rather than a
          shadow */}
    </>
  );
}

export default function Deck(props: DeckProps) {
  return (
    <Canvas
      shadows={{ type: THREE.PCFSoftShadowMap }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      camera={{ fov: 34, position: [0, 16, 14] }}
    >
      <FitCamera cassetteIn={props.cassetteIn} />
      <Scene {...props} />
    </Canvas>
  );
}
