import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, RoundedBox } from '@react-three/drei';
import {
  Bloom,
  ChromaticAberration,
  EffectComposer,
  Noise,
  Vignette,
} from '@react-three/postprocessing';
import { BlendFunction } from 'postprocessing';
import * as THREE from 'three';
import { album } from '../data/album';
import { makeKeyTexture, makeLabelTexture, makeTapeTexture } from './labelTexture';
import {
  brushedMetalMaps,
  chromeRoughness,
  disposeMaps,
  mouldedPlasticMaps,
} from './surfaceTextures';
import type { TapeDeck } from '../audio/useTapeDeck';

// ---- cassette geometry (1 unit = 10mm; a real cassette is 100 × 63.5 × 12) --
const SHELL_W = 10;
const SHELL_D = 6.35;
const SHELL_T = 1.15;
const WALL_T = 0.22;
// Walls stop just short of the label planes and inside the label edges.
// Coplanar faces z-fight, which shows up as a flickering outline.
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
// Out of the deck the cassette sits apart and tipped well over. Hovering flat
// directly above the well reads as an open LID, not a separate tape.
const CASSETTE_OUT_X = 1.9;
const CASSETTE_OUT_Y = 4.5;
const CASSETTE_OUT_Z = 2.7;
const CASSETTE_OUT_TILT = -0.62;
const CASSETTE_OUT_ROLL = 0.22;

const BOX_X = DECK_W / 2 + 0.6;
const BOX_Z = DECK_D / 2 + 0.6;
const BOX_BOTTOM = -DECK_H - WELL_DEPTH - 0.6;

const FIT_BOX_IN = new THREE.Box3(
  new THREE.Vector3(-BOX_X, BOX_BOTTOM, -BOX_Z),
  new THREE.Vector3(BOX_X, 0.6, BOX_Z)
);
const FIT_BOX_OUT = new THREE.Box3(
  new THREE.Vector3(-BOX_X, BOX_BOTTOM, -BOX_Z),
  new THREE.Vector3(BOX_X, CASSETTE_OUT_Y + 1.6, BOX_Z)
);

const pluck = (p: number) => Math.max(0, Math.min(1, p));

function packRadius(fraction: number) {
  const f = pluck(fraction);
  return Math.sqrt(HUB_R * HUB_R + f * (PACK_R_MAX * PACK_R_MAX - HUB_R * HUB_R));
}

/** Procedural PBR maps, generated once and shared across every surface. */
function useSurfaceMaps() {
  const maps = useMemo(
    () => ({
      brushed: brushedMetalMaps(512),
      plastic: mouldedPlasticMaps(512),
      chrome: chromeRoughness(512),
    }),
    []
  );
  useEffect(
    () => () =>
      disposeMaps(
        maps.brushed.map,
        maps.brushed.roughnessMap,
        maps.brushed.normalMap,
        maps.plastic.roughnessMap,
        maps.plastic.normalMap,
        maps.chrome
      ),
    [maps]
  );
  return maps;
}

type PlasticMaps = ReturnType<typeof mouldedPlasticMaps>;

/**
 * Keeps the deck in frame at any viewport aspect and re-frames as the cassette
 * comes and goes. Binary-searches the smallest distance at which every corner
 * of the scene box projects inside the frustum.
 */
function FitCamera({ cassetteIn }: { cassetteIn: boolean }) {
  const { camera, size } = useThree();
  const dir = useMemo(() => new THREE.Vector3(0, 0.7576, 0.6531).normalize(), []);
  const plan = useRef<{
    inD: number;
    outD: number;
    inC: THREE.Vector3;
    outC: THREE.Vector3;
  } | null>(null);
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

/** Rotates the scene's environment map (drei's Environment takes no rotation). */
function EnvRotation({ y }: { y: number }) {
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    scene.environmentRotation = new THREE.Euler(0, y, 0);
  }, [scene, y]);
  return null;
}

/** A slotted screw head — small, but its absence reads as "toy". */
function Screw({ position, r = 0.15 }: { position: [number, number, number]; r?: number }) {
  return (
    <group position={position}>
      <mesh castShadow>
        <cylinderGeometry args={[r, r, 0.06, 20]} />
        <meshStandardMaterial color="#7d858f" metalness={0.9} roughness={0.48} />
      </mesh>
      <mesh position={[0, 0.033, 0]}>
        <boxGeometry args={[r * 1.5, 0.02, r * 0.22]} />
        <meshStandardMaterial color="#1c2026" metalness={0.4} roughness={0.72} />
      </mesh>
    </group>
  );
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
        <meshStandardMaterial map={tape} color="#8b7d70" roughness={0.6} metalness={0.16} />
      </mesh>
      <group ref={spinRef}>
        <mesh position={[0, 0.06, 0]} castShadow>
          <cylinderGeometry args={[HUB_R, HUB_R, 0.7, 32]} />
          <meshStandardMaterial color="#f2ece0" roughness={0.28} metalness={0.08} />
        </mesh>
        {teeth.map((a, i) => (
          <mesh key={i} position={[Math.cos(a) * 0.38, 0.26, Math.sin(a) * 0.38]} rotation={[0, -a, 0]}>
            <boxGeometry args={[0.26, 0.1, 0.11]} />
            <meshStandardMaterial color="#dad1be" roughness={0.4} />
          </mesh>
        ))}
        <mesh position={[0, 0.3, 0]}>
          <cylinderGeometry args={[0.17, 0.17, 0.09, 24]} />
          <meshStandardMaterial color="#8f8677" roughness={0.42} metalness={0.42} />
        </mesh>
      </group>
    </group>
  );
}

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
    // Plain, opaque, no micro-maps. At cassette scale the normal/roughness maps
    // land at roughly one texel per screen pixel on the thin side walls, so
    // they alias into speckle instead of reading as surface texture. The window
    // in the label is what shows the mechanism, not shell transparency.
    <meshStandardMaterial color="#4a515c" roughness={0.52} metalness={0.16} envMapIntensity={1.0} />
  );

  const wall = (pos: [number, number, number], size: [number, number, number]) => (
    <mesh position={pos} castShadow receiveShadow>
      <boxGeometry args={size} />
      {shell}
    </mesh>
  );

  return (
    <group rotation={[flipped ? Math.PI : 0, 0, 0]}>
      {wall([0, 0, -SHELL_D / 2 + WALL_T / 2 + WALL_INSET], [SHELL_W - WALL_INSET * 2, WALL_H, WALL_T])}
      {/* head opening: the front wall is SPLIT so the opening is a real gap in
          the shell rather than a box intersecting the wall, which z-fights */}
      {[
        [-(2.8 + (SHELL_W - 2.8) / 2), (SHELL_W - 2.8) / 2],
        [2.8 + (SHELL_W - 2.8) / 2, (SHELL_W - 2.8) / 2],
      ].map(([cx, w]) => (
        <mesh key={cx} position={[cx, 0, SHELL_D / 2 - WALL_T / 2 - WALL_INSET]} castShadow receiveShadow>
          <boxGeometry args={[w, WALL_H, WALL_T]} />
          {shell}
        </mesh>
      ))}
      <mesh position={[0, -0.18, SHELL_D / 2 - WALL_T - 0.06]}>
        <boxGeometry args={[5.6, 0.44, 0.2]} />
        <meshStandardMaterial color="#0d1014" roughness={0.88} metalness={0.05} />
      </mesh>
      {wall([-SHELL_W / 2 + WALL_T / 2 + WALL_INSET, 0, 0], [WALL_T, WALL_H, SHELL_D - WALL_INSET * 2])}
      {wall([SHELL_W / 2 - WALL_T / 2 - WALL_INSET, 0, 0], [WALL_T, WALL_H, SHELL_D - WALL_INSET * 2])}

      <Reel x={-REEL_X} packRef={packA} spinRef={spinA} />
      <Reel x={REEL_X} packRef={packB} spinRef={spinB} />

      {/* tape path along the front, over fixed guides */}
      <mesh position={[0, -0.02, 2.04]} castShadow>
        <boxGeometry args={[8.6, 0.09, 0.16]} />
        <meshStandardMaterial color="#6a5a4c" roughness={0.4} metalness={0.16} />
      </mesh>
      {[-4.3, 4.3].map((x) => (
        <mesh key={x} position={[x, 0, 2.04]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.16, 0.16, 0.34, 20]} />
          <meshStandardMaterial color="#c3bbaa" roughness={0.33} metalness={0.48} />
        </mesh>
      ))}

      {/* write-protect tabs, set inboard so they do not intersect the wall */}
      {[-3.3, 3.3].map((x) => (
        <mesh key={x} position={[x, 0.22, -SHELL_D / 2 + WALL_T + 0.16]}>
          <boxGeometry args={[0.62, 0.32, 0.22]} />
          <meshStandardMaterial color="#616873" roughness={0.62} metalness={0.15} />
        </mesh>
      ))}

      {(
        [
          [-4.35, -2.55],
          [4.35, -2.55],
          [-4.35, 2.55],
          [4.35, 2.55],
        ] as [number, number][]
      ).map(([x, z]) => (
        <Screw key={`${x},${z}`} position={[x, SHELL_T / 2 + 0.004, z]} r={0.11} />
      ))}

      <mesh position={[0, SHELL_T / 2, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[SHELL_W, SHELL_D]} />
        <meshStandardMaterial map={labelA} alphaTest={0.5} roughness={0.7} />
      </mesh>
      <mesh position={[0, -SHELL_T / 2, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[SHELL_W, SHELL_D]} />
        <meshStandardMaterial map={labelB} alphaTest={0.5} roughness={0.7} />
      </mesh>
    </group>
  );
}

function TransportKey({
  x,
  label,
  active,
  accent,
  onPress,
  plastic,
}: {
  x: number;
  label: string;
  active: boolean;
  accent?: boolean;
  onPress: () => void;
  plastic: PlasticMaps;
}) {
  const ref = useRef<THREE.Group>(null);
  const tex = useMemo(() => makeKeyTexture(label), [label]);
  const normalScale = useMemo(() => new THREE.Vector2(0.1, 0.1), []);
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
        <RoundedBox args={[1.7, 0.5, 1.7]} radius={0.07} smoothness={5} castShadow>
          <meshStandardMaterial
            color={accent ? '#dde4ec' : '#aab3be'}
            roughnessMap={plastic.roughnessMap}
            normalMap={plastic.normalMap}
            normalScale={normalScale}
            roughness={1}
            metalness={0.3}
            emissive={active ? '#8dffb4' : '#000000'}
            emissiveIntensity={active ? 0.18 : 0}
            envMapIntensity={1.2}
          />
        </RoundedBox>
        {/* the key's function, on its face */}
        <mesh position={[0, 0.256, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.5, 1.5]} />
          <meshBasicMaterial map={tex} transparent depthWrite={false} />
        </mesh>
        {/* active indicator bar at the base of the key */}
        <mesh position={[0, 0.02, 0.98]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.2, 0.12]} />
          <meshBasicMaterial color={active ? '#8dffb4' : '#3a4048'} />
        </mesh>
      </group>
      {/* recessed collar the key sits in — without it the keys read as
          stickers on a flat surface */}
      <mesh position={[0, -0.3, 0]} receiveShadow>
        <boxGeometry args={[1.88, 0.16, 1.88]} />
        <meshStandardMaterial color="#171c22" roughness={0.85} metalness={0.2} />
      </mesh>
    </group>
  );
}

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
  const maps = useSurfaceMaps();
  const plasticNormal = useMemo(() => new THREE.Vector2(0.08, 0.08), []);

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
      {/* A real product-photography HDRI (Poly Haven, CC0) does the heavy
          lifting. Rotated so its very hot strobe sits behind the camera rather
          than reflecting straight into the lens as a blown-out blob. */}
      <Environment files={`${import.meta.env.BASE_URL}hdri/studio_small_03_1k.hdr`} />
      <EnvRotation y={2.35} />

      <ambientLight intensity={0.12} />
      <directionalLight
        position={[7, 15, 9]}
        intensity={1.7}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0006}
        shadow-normalBias={0.02}
      >
        <orthographicCamera attach="shadow-camera" args={[-18, 18, 18, -18, 1, 46]} />
      </directionalLight>
      <spotLight
        position={[-9, 11, 7]}
        angle={0.75}
        penumbra={1}
        intensity={45}
        castShadow
        shadow-mapSize={[1024, 1024]}
      />
      <pointLight position={[0, 5.5, 4.5]} intensity={11} color="#8dffb4" distance={20} decay={2} />

      {/* deck body: brushed aluminium */}
      <RoundedBox
        args={[DECK_W, DECK_H, DECK_D]}
        radius={0.34}
        smoothness={6}
        position={[0, -DECK_H / 2 - WELL_DEPTH, 0]}
        receiveShadow
        castShadow
      >
        <meshPhysicalMaterial
          map={maps.brushed.map}
          roughnessMap={maps.brushed.roughnessMap}
          color="#5b6472"
          roughness={0.85}
          metalness={0.95}
          // Real brushed metal reads through ANISOTROPIC reflection, not a bumpy
          // normal map. A per-texel normal here just speckles into visible grain.
          anisotropy={0.78}
          anisotropyRotation={0}
          envMapIntensity={1.25}
        />
      </RoundedBox>

      {/* well walls: moulded dark plastic */}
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
          smoothness={4}
          position={w.pos as [number, number, number]}
          receiveShadow
          castShadow
        >
          <meshStandardMaterial
            roughnessMap={maps.plastic.roughnessMap}
            normalMap={maps.plastic.normalMap}
            normalScale={plasticNormal}
            color="#353d49"
            roughness={1}
            metalness={0.34}
            envMapIntensity={0.9}
          />
        </RoundedBox>
      ))}

      {/* well floor, with a faint green wash from the lamp */}
      <mesh position={[0, -WELL_DEPTH + 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[WELL_W, WELL_D]} />
        <meshStandardMaterial
          color="#161c23"
          roughness={0.5}
          metalness={0.32}
          emissive="#1d5c3c"
          emissiveIntensity={0.2}
        />
      </mesh>

      {/* chrome rim: a frame, never a slab across the opening */}
      {[
        { pos: [0, 0.02, -(WELL_D / 2 + 0.17)], size: [WELL_W + 0.8, 0.08, 0.34] },
        { pos: [0, 0.02, WELL_D / 2 + 0.17], size: [WELL_W + 0.8, 0.08, 0.34] },
        { pos: [-(WELL_W / 2 + 0.17), 0.02, 0], size: [0.34, 0.08, WELL_D] },
        { pos: [WELL_W / 2 + 0.17, 0.02, 0], size: [0.34, 0.08, WELL_D] },
      ].map((b, i) => (
        <mesh key={i} position={b.pos as [number, number, number]} castShadow>
          <boxGeometry args={b.size as [number, number, number]} />
          <meshStandardMaterial
            color="#eff4f9"
            roughnessMap={maps.chrome}
            roughness={1}
            metalness={1}
            envMapIntensity={1.8}
          />
        </mesh>
      ))}

      {/* top-plate seams */}
      {[-7.2, 7.2].map((x) => (
        <mesh key={x} position={[x, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.05, DECK_D - 1.4]} />
          <meshStandardMaterial color="#161b21" roughness={0.9} />
        </mesh>
      ))}

      {/* top-plate screws */}
      {(
        [
          [-9.1, -5.7],
          [9.1, -5.7],
          [-9.1, 5.7],
          [9.1, 5.7],
        ] as [number, number][]
      ).map(([x, z]) => (
        <Screw key={`${x},${z}`} position={[x, 0.02, z]} r={0.17} />
      ))}

      {/* rear connector panel */}
      <group position={[0, -DECK_H / 2 - WELL_DEPTH + 0.66, -DECK_D / 2 - 0.02]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <planeGeometry args={[9.4, 1.6]} />
          <meshStandardMaterial color="#14181d" roughness={0.72} metalness={0.32} />
        </mesh>
        {[-3.0, -2.0, 2.0, 3.0].map((x) => (
          <mesh key={x} position={[x, 0, 0.035]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.32, 0.32, 0.2, 20]} />
            <meshStandardMaterial color="#cfa851" metalness={1} roughness={0.28} />
          </mesh>
        ))}
        <mesh position={[0, 0, 0.035]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.34, 0.34, 0.24, 20]} />
          <meshStandardMaterial color="#2a2f36" metalness={0.7} roughness={0.42} />
        </mesh>
      </group>

      {/* rubber feet */}
      {(
        [
          [-8.4, -5.0],
          [8.4, -5.0],
          [-8.4, 5.0],
          [8.4, 5.0],
        ] as [number, number][]
      ).map(([x, z]) => (
        <mesh key={`${x},${z}`} position={[x, -DECK_H - WELL_DEPTH - 0.1, z]} castShadow>
          <cylinderGeometry args={[0.5, 0.44, 0.24, 24]} />
          <meshStandardMaterial color="#14171b" roughness={0.95} metalness={0.05} />
        </mesh>
      ))}

      <group position={[0, 0.02, -(WELL_D / 2 + frontWall / 2)]}>
        <group position={[-5.4, 0, 0]}>
          <Counter elapsedRef={elapsedRef} />
        </group>
        <group position={[4.2, 0, 0]}>
          <VuMeters playing={playing} />
        </group>
      </group>

      <group position={[0, 0.34, WELL_D / 2 + frontWall / 2]}>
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
            plastic={maps.plastic}
          />
        ))}
      </group>

      <group ref={cassette} position={[CASSETTE_OUT_X, CASSETTE_OUT_Y, CASSETTE_OUT_Z]}>
        <Cassette
          fractionRef={deck.fractionRef}
          playing={playing && cassetteIn}
          sideIndex={deck.sideIndex}
          flipped={flipped}
        />
      </group>
    </>
  );
}

export default function Deck(props: DeckProps) {
  return (
    <Canvas
      shadows={{ type: THREE.PCFSoftShadowMap }}
      dpr={[1, 2]}
      gl={{
        antialias: true,
        alpha: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 0.86,
      }}
      camera={{ fov: 34, position: [0, 16, 14] }}
    >
      <FitCamera cassetteIn={props.cassetteIn} />
      <Scene {...props} />
      <EffectComposer multisampling={0}>
        <Bloom intensity={0.22} luminanceThreshold={0.9} luminanceSmoothing={0.2} mipmapBlur />
        <ChromaticAberration
          blendFunction={BlendFunction.NORMAL}
          offset={new THREE.Vector2(0.0005, 0.0006)}
          radialModulation={false}
          modulationOffset={0}
        />
        <Vignette eskil={false} offset={0.3} darkness={0.66} />
        <Noise premultiply blendFunction={BlendFunction.OVERLAY} opacity={0.018} />
      </EffectComposer>
    </Canvas>
  );
}
