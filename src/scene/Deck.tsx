import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer, RoundedBox } from '@react-three/drei';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { Bloom, EffectComposer, N8AO, Noise, ToneMapping, Vignette } from '@react-three/postprocessing';
import { BlendFunction, ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { album } from '../data/album';
import { makeBadgeTexture, makeKeyTexture, makeLabelTexture, makeTapeTexture } from './labelTexture';
import { brushedMetalMaps, chromeRoughness, disposeMaps, mouldedPlasticMaps } from './surfaceTextures';
import {
  CAS,
  CAS_LABEL_D,
  CAS_LABEL_W,
  makeHubGeometry,
  makeShellGeometry,
  makeTrapezoidGeometry,
  makeWindowPaneGeometry,
} from './cassetteShell';
import type { TapeDeck } from '../audio/useTapeDeck';

// ---- cassette geometry (1 unit = 10mm; a real cassette is 100 × 63.5 × 12) --
const SHELL_T = CAS.T;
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
// directly above the well reads as an open LID, not a separate tape. It tips
// TOWARD the camera: with a real 12 mm-thick shell, tipping it away showed
// mostly the bottom edge and hid the label.
const CASSETTE_OUT_X = 1.9;
const CASSETTE_OUT_Y = 4.5;
const CASSETTE_OUT_Z = 2.7;
const CASSETTE_OUT_TILT = 0.38;
const CASSETTE_OUT_ROLL = 0.22;

const BOX_X = DECK_W / 2 + 0.6;
const BOX_Z = DECK_D / 2 + 0.6;
const BOX_BOTTOM = -DECK_H - WELL_DEPTH - 0.6;
const FLOOR_Y = -DECK_H - WELL_DEPTH - 0.22;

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
  const maxAniso = useThree((s) => s.gl.capabilities.getMaxAnisotropy());
  const maps = useMemo(
    () => ({
      brushed: brushedMetalMaps(1024, Math.min(16, maxAniso)),
      plastic: mouldedPlasticMaps(512),
      chrome: chromeRoughness(512),
    }),
    [maxAniso]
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

const HDRI_URL = `${import.meta.env.BASE_URL}hdri/studio_small_03_1k.hdr`;
// The studio HDRI's strobe peaks at ~3,500× middle grey (p99.9 is ~160, the
// softboxes ~15). Unclamped, that one hot spot reflects off every glossy
// surface at values no Bloom threshold can separate from the LEDs, and at a
// large canvas the whole frame washes out. Clamping keeps the softboxes and
// the photographic falloff and drops only the strobe's excess energy.
const HDRI_CLAMP = 24;

function clampedEquirect(src: THREE.DataTexture, ceiling: number): THREE.DataTexture {
  const { data: raw, width, height } = src.image as { data: Uint16Array | Float32Array; width: number; height: number };
  let data: Uint16Array | Float32Array;
  if (raw instanceof Uint16Array) {
    const max = THREE.DataUtils.toHalfFloat(ceiling);
    // half floats of non-negative values sort the same as their bit patterns
    data = raw.map((v, i) => (i % 4 !== 3 && v > max ? max : v));
  } else {
    data = raw.map((v, i) => (i % 4 !== 3 ? Math.min(v, ceiling) : v));
  }
  // the HDR loader always yields RGBA (half or full float)
  const out = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, src.type);
  out.colorSpace = src.colorSpace;
  out.minFilter = THREE.LinearFilter;
  out.magFilter = THREE.LinearFilter;
  out.generateMipmaps = false;
  out.flipY = src.flipY;
  out.mapping = THREE.EquirectangularReflectionMapping;
  out.needsUpdate = true;
  return out;
}

/** Poly Haven studio HDRI (CC0), clamped, as the scene environment. */
function StudioEnvironment() {
  const loaded = useLoader(HDRLoader, HDRI_URL);
  // Clamp a COPY: the loader's texture is cached and shared, so it stays as
  // loaded and this component owns (and disposes) the clamped one.
  const tex = useMemo(() => clampedEquirect(loaded, HDRI_CLAMP), [loaded]);
  useEffect(() => () => tex.dispose(), [tex]);
  // Unrotated: with the strobe clamped, this orientation lays the studio's
  // big softbox across the brushed top as a long, soft highlight. (Rotating it
  // away, as the unclamped version needed, leaves the metal mirror-black.)
  return (
    <Environment map={tex} resolution={512} environmentIntensity={0.55}>
      {/* a large white sweep card high behind the deck: the top plate faces
          it, so the brushed aluminium reads silver rather than mirror-black */}
      <Lightformer form="rect" intensity={1.6} position={[0, 10, -10]} rotation-x={Math.PI / 3} scale={[40, 14, 1]} />
      <Lightformer form="rect" intensity={0.5} position={[-14, 5, 4]} rotation-y={Math.PI / 2} scale={[14, 8, 1]} />
    </Environment>
  );
}

/**
 * A cross-head screw, sitting in a shallow counterbore. Small, but its absence
 * (or a flat slotted disc) reads as "toy".
 */
function Screw({ position, r = 0.15 }: { position: [number, number, number]; r?: number }) {
  return (
    <group position={position}>
      {/* counterbore shadow ring */}
      <mesh position={[0, -0.012, 0]}>
        <cylinderGeometry args={[r * 1.28, r * 1.28, 0.02, 28]} />
        <meshStandardMaterial color="#0b0d10" roughness={0.9} />
      </mesh>
      {/* domed head */}
      <mesh castShadow scale={[1, 0.38, 1]}>
        <sphereGeometry args={[r, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color="#9aa1aa" metalness={1} roughness={0.32} />
      </mesh>
      {[0, Math.PI / 2].map((a) => (
        <mesh key={a} position={[0, r * 0.34, 0]} rotation={[0, a, 0]}>
          <boxGeometry args={[r * 1.25, r * 0.16, r * 0.2]} />
          <meshStandardMaterial color="#14171b" metalness={0.5} roughness={0.7} />
        </mesh>
      ))}
    </group>
  );
}

interface ReelProps {
  x: number;
  packRef: React.MutableRefObject<THREE.Mesh | null>;
  spinRef: React.MutableRefObject<THREE.Group | null>;
  tape: THREE.Texture;
  hub: THREE.BufferGeometry;
}

/** One reel: the wound tape pack, and the white nylon hub it is wound on. */
function Reel({ x, packRef, spinRef, tape, hub }: ReelProps) {
  return (
    <group position={[x, 0, 0]}>
      <mesh ref={packRef} castShadow receiveShadow>
        <cylinderGeometry args={[1, 1, 0.38, 96, 1]} />
        {/* oxide-coated tape: dark brown, faintly glossy on the wound face */}
        <meshPhysicalMaterial
          map={tape}
          color="#5a4a3e"
          roughness={0.5}
          metalness={0.05}
          clearcoat={0.15}
          clearcoatRoughness={0.5}
        />
      </mesh>
      <group ref={spinRef}>
        <mesh geometry={hub} castShadow receiveShadow>
          <meshPhysicalMaterial color="#f1ede4" roughness={0.38} metalness={0} sheen={0.3} sheenRoughness={0.6} />
        </mesh>
        {/* the flange the tape is wound against */}
        <mesh position={[0, -0.22, 0]}>
          <cylinderGeometry args={[HUB_R + 0.04, HUB_R + 0.04, 0.03, 48]} />
          <meshStandardMaterial color="#d9d4c9" roughness={0.5} />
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

  const res = useMemo(
    () => ({
      labelA: makeLabelTexture(album.sides[0]),
      labelB: makeLabelTexture(album.sides[1]),
      tape: makeTapeTexture(),
      shell: makeShellGeometry(),
      pane: makeWindowPaneGeometry(),
      trap: makeTrapezoidGeometry(),
      hub: makeHubGeometry(HUB_R, 0.42, 0.56),
    }),
    []
  );
  useEffect(
    () => () => {
      res.labelA.dispose();
      res.labelB.dispose();
      res.tape.dispose();
      res.shell.dispose();
      res.pane.dispose();
      res.trap.dispose();
      res.hub.dispose();
    },
    [res]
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

  const labelY = SHELL_T / 2 + 0.006;
  const labelCx = (CAS.label.x0 + CAS.label.x1) / 2;
  const labelCz = (CAS.label.z0 + CAS.label.z1) / 2;
  const paneInset = 0.05;

  return (
    // Turned over about the front-to-back axis, the way a hand flips a tape:
    // the head edge stays at the front and the reels swap sides, so the tape
    // still runs left to right past the heads on both sides.
    <group rotation={[0, 0, flipped ? Math.PI : 0]}>
      {/* the shell: one bevelled solid, smoked-black polystyrene */}
      <mesh geometry={res.shell} castShadow receiveShadow>
        <meshPhysicalMaterial
          color="#141619"
          roughness={0.4}
          metalness={0}
          clearcoat={0.35}
          clearcoatRoughness={0.25}
          envMapIntensity={0.9}
        />
      </mesh>

      {/* window glazing, top and bottom: almost clear, but it carries the
          studio reflections, which is what tells the eye "there's plastic here" */}
      {[1, -1].map((s) => (
        <mesh
          key={s}
          geometry={res.pane}
          position={[0, s * (SHELL_T / 2 - paneInset), 0]}
          rotation={[s > 0 ? 0 : Math.PI, 0, 0]}
          renderOrder={2}
        >
          <meshPhysicalMaterial
            color="#e8eef2"
            transparent
            opacity={0.1}
            roughness={0.04}
            metalness={0}
            clearcoat={1}
            clearcoatRoughness={0.03}
            depthWrite={false}
            envMapIntensity={1.4}
          />
        </mesh>
      ))}

      <Reel x={-REEL_X} packRef={packA} spinRef={spinA} tape={res.tape} hub={res.hub} />
      <Reel x={REEL_X} packRef={packB} spinRef={spinB} tape={res.tape} hub={res.hub} />

      {/* tape run across the front, standing on edge between the guides */}
      <mesh position={[0, 0, 1.9]}>
        <boxGeometry args={[8.4, 0.38, 0.012]} />
        <meshStandardMaterial color="#3b2a20" roughness={0.35} metalness={0.1} />
      </mesh>
      {[-4.05, 4.05].map((x) => (
        <mesh key={x} position={[x, 0, 1.95]}>
          <cylinderGeometry args={[0.13, 0.13, 0.62, 24]} />
          <meshStandardMaterial color="#e6e1d6" roughness={0.3} />
        </mesh>
      ))}

      {/* each face: front trapezoid, capstan holes, screws. The underside copy
          is the same group rolled over about the front-to-back axis. */}
      {[0, Math.PI].map((rz) => (
        <group key={rz} rotation={[0, 0, rz]}>
          <mesh geometry={res.trap} position={[0, SHELL_T / 2 - 0.004, 0]} castShadow receiveShadow>
            <meshPhysicalMaterial color="#202328" roughness={0.42} clearcoat={0.4} clearcoatRoughness={0.3} />
          </mesh>
          {[-2.1, 2.1].map((x) => (
            <mesh key={x} position={[x, SHELL_T / 2 + CAS.trap.h + 0.003, 2.9]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.1, 20]} />
              <meshBasicMaterial color="#050607" />
            </mesh>
          ))}
          {[...CAS.backScrews, ...CAS.frontScrews].map(([x, z]) => (
            <Screw
              key={`${x},${z}`}
              position={[x, SHELL_T / 2 + (Math.abs(x) < 0.01 ? CAS.trap.h : 0) + 0.004, z]}
              r={CAS.screwR}
            />
          ))}
        </group>
      ))}

      {/* labels. Side B's sits on the underside, turned so that once the
          cassette is rolled over it reads the right way up. */}
      <mesh position={[labelCx, labelY, labelCz]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[CAS_LABEL_W, CAS_LABEL_D]} />
        <meshStandardMaterial map={res.labelA} alphaTest={0.5} roughness={0.78} envMapIntensity={0.7} />
      </mesh>
      <mesh position={[labelCx, -labelY, labelCz]} rotation={[Math.PI / 2, 0, Math.PI]}>
        <planeGeometry args={[CAS_LABEL_W, CAS_LABEL_D]} />
        <meshStandardMaterial map={res.labelB} alphaTest={0.5} roughness={0.78} envMapIntensity={0.7} />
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
  brushed,
}: {
  x: number;
  label: string;
  active: boolean;
  accent?: boolean;
  onPress: () => void;
  brushed: ReturnType<typeof brushedMetalMaps>;
}) {
  const ref = useRef<THREE.Group>(null);
  const tex = useMemo(() => makeKeyTexture(label), [label]);
  useEffect(() => () => tex.dispose(), [tex]);
  const ledOn = useMemo(() => new THREE.Color('#8dffb4').multiplyScalar(5), []);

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
        {/* satin-aluminium cap on a black plastic stem */}
        <RoundedBox args={[1.7, 0.42, 1.7]} radius={0.1} smoothness={6} castShadow receiveShadow>
          <meshPhysicalMaterial
            color={accent ? '#d4d9de' : '#bcc2c8'}
            map={brushed.map}
            roughnessMap={brushed.roughnessMap}
            roughness={1.6}
            metalness={0.65}
            envMapIntensity={1.0}
          />
        </RoundedBox>
        <mesh position={[0, -0.26, 0]}>
          <boxGeometry args={[1.5, 0.2, 1.5]} />
          <meshStandardMaterial color="#111418" roughness={0.7} />
        </mesh>
        {/* the key's function, printed on its face */}
        <mesh position={[0, 0.213, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.5, 1.5]} />
          <meshStandardMaterial map={tex} transparent depthWrite={false} roughness={0.6} />
        </mesh>
        {/* status LED at the base of the key */}
        <mesh position={[0, 0.02, 0.98]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[1.0, 0.1]} />
          <meshBasicMaterial color={active ? ledOn : '#20262c'} toneMapped={false} />
        </mesh>
      </group>
      {/* recessed collar the key sits in */}
      <mesh position={[0, -0.3, 0]} receiveShadow>
        <boxGeometry args={[1.9, 0.16, 1.9]} />
        <meshStandardMaterial color="#0d1013" roughness={0.85} metalness={0.2} />
      </mesh>
    </group>
  );
}

/** A smoked acrylic display window: dark, glossy, mostly reflections. */
function SmokedGlass({ w, d }: { w: number; d: number }) {
  return (
    <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
      <planeGeometry args={[w, d]} />
      <meshPhysicalMaterial
        color="#0a0d10"
        transparent
        opacity={0.28}
        roughness={0.05}
        clearcoat={1}
        clearcoatRoughness={0.02}
        depthWrite={false}
        envMapIntensity={1.6}
      />
    </mesh>
  );
}

/** Fluorescent-display tape counter behind a smoked window. */
function Counter({ elapsedRef }: { elapsedRef: React.MutableRefObject<number> }) {
  const { texture, canvas, ctx } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const context = c.getContext('2d')!;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return { texture: t, canvas: c, ctx: context };
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  const glow = useMemo(() => new THREE.Color(3.4, 3.4, 3.4), []);

  const last = useRef(-1);
  useFrame(() => {
    const secs = Math.floor(elapsedRef.current);
    if (secs === last.current) return;
    last.current = secs;
    ctx.fillStyle = '#07090c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const text = `${String(Math.floor(secs / 60)).padStart(2, '0')}${String(secs % 60).padStart(2, '0')}`;
    ctx.font = '700 176px ui-monospace, "DejaVu Sans Mono", Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 4; i++) {
      const x = 128 + i * 256;
      // unlit segments ghost behind the lit digit, as on a real display
      ctx.fillStyle = 'rgba(141,255,180,0.07)';
      ctx.fillText('8', x, 136);
      ctx.fillStyle = '#b8ffd2';
      ctx.shadowColor = 'rgba(141,255,180,0.8)';
      ctx.shadowBlur = 18;
      ctx.fillText(text[i], x, 136);
      ctx.shadowBlur = 0;
    }
    texture.needsUpdate = true;
  });

  return (
    <group>
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.4, 1.1]} />
        <meshBasicMaterial map={texture} toneMapped={false} color={glow} />
      </mesh>
      <SmokedGlass w={4.6} d={1.3} />
    </group>
  );
}

function VuMeters({ playing }: { playing: boolean }) {
  const bars = useRef<THREE.Group>(null);
  const segs = 8;
  const colours = useMemo(
    () =>
      Array.from({ length: segs }, (_, i) =>
        new THREE.Color(i > 5 ? '#ffb24d' : '#7dffad').multiplyScalar(4.5)
      ),
    []
  );
  useFrame((state) => {
    if (!bars.current) return;
    const t = state.clock.elapsedTime;
    const level = playing ? 0.35 + 0.6 * Math.abs(Math.sin(t * 2.1) * Math.sin(t * 5.3)) : 0;
    // LED ladder: segments are lit or dark, not stretched bars
    bars.current.children.forEach((child, i) => {
      const lit = (i + 0.5) / segs < level * (0.9 + 0.2 * Math.abs(Math.sin(t * 7 + i)));
      const m = (child as THREE.Mesh).material as THREE.MeshBasicMaterial;
      m.color.copy(colours[i]).multiplyScalar(lit ? 1 : 0.07);
    });
  });
  return (
    <group position={[0, 0.02, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.6, 1.5]} />
        <meshBasicMaterial color="#07090c" />
      </mesh>
      <group ref={bars} position={[0, 0.012, 0]}>
        {Array.from({ length: segs }, (_, i) => (
          <mesh key={i} position={[-1.75 + i * 0.5, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.34, 0.9]} />
            <meshBasicMaterial color={colours[i]} toneMapped={false} />
          </mesh>
        ))}
      </group>
      <SmokedGlass w={4.6} d={1.5} />
    </group>
  );
}

/** Printed brand line on the top plate. */
function Badge() {
  const tex = useMemo(() => makeBadgeTexture(), []);
  useEffect(() => () => tex.dispose(), [tex]);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[8, 1]} />
      <meshStandardMaterial map={tex} transparent depthWrite={false} roughness={0.5} />
    </mesh>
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

  // Brushed aluminium, shared by the top-plate pieces.
  const alu = (
    <meshPhysicalMaterial
      map={maps.brushed.map}
      roughnessMap={maps.brushed.roughnessMap}
      color="#a7adb4"
      roughness={0.9}
      metalness={1}
      // Brushed metal reads through ANISOTROPIC reflection: the softbox
      // highlight stretches across the grain into a long streak.
      anisotropy={0.45}
      anisotropyRotation={0}
      envMapIntensity={1.0}
    />
  );

  return (
    <>
      {/* Poly Haven studio HDRI (CC0) for ambient light and reflections, plus
          virtual softboxes baked into the same environment map. Product
          photographers light metal with large sources; their reflections are
          most of what reads as "real" on aluminium and glossy plastic. */}
      <StudioEnvironment />

      {/* key light: one hard-ish source for crisp shadows under the keys */}
      <directionalLight
        position={[7, 15, 9]}
        intensity={1.1}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      >
        <orthographicCamera attach="shadow-camera" args={[-16, 16, 16, -16, 1, 46]} />
      </directionalLight>
      <pointLight position={[0, 4.5, 3.5]} intensity={2.5} color="#8dffb4" distance={14} decay={2} />

      {/* the surface the deck stands on: a soft contact shadow only, so it is
          grounded without painting a floor over the page */}
      <ContactShadows position={[0, FLOOR_Y, 0]} scale={[34, 24]} resolution={1024} blur={2.6} far={4} opacity={0.75} />

      {/* deck body: black-anodised sides */}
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
          color="#2a2e34"
          roughness={0.9}
          metalness={0.9}
          anisotropy={0.7}
          clearcoat={0.15}
          clearcoatRoughness={0.4}
          envMapIntensity={1.1}
        />
      </RoundedBox>

      {/* top plate around the well: brushed aluminium */}
      {[
        { pos: [-(DECK_W + WELL_W) / 4, -WELL_DEPTH / 2, 0], size: [sideWall, WELL_DEPTH, DECK_D] },
        { pos: [(DECK_W + WELL_W) / 4, -WELL_DEPTH / 2, 0], size: [sideWall, WELL_DEPTH, DECK_D] },
        { pos: [0, -WELL_DEPTH / 2, -(DECK_D + WELL_D) / 4], size: [WELL_W, WELL_DEPTH, frontWall] },
        { pos: [0, -WELL_DEPTH / 2, (DECK_D + WELL_D) / 4], size: [WELL_W, WELL_DEPTH, frontWall] },
      ].map((w, i) => (
        <RoundedBox
          key={i}
          args={w.size as [number, number, number]}
          radius={0.06}
          smoothness={4}
          position={w.pos as [number, number, number]}
          receiveShadow
          castShadow
        >
          {alu}
        </RoundedBox>
      ))}

      {/* cassette well floor: black moulded plastic */}
      <mesh position={[0, -WELL_DEPTH + 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[WELL_W, WELL_D]} />
        <meshStandardMaterial
          color="#111418"
          roughnessMap={maps.plastic.roughnessMap}
          roughness={1}
          metalness={0.1}
          emissive="#0f3a26"
          emissiveIntensity={0.12}
        />
      </mesh>
      {/* the two spindles and the head block the cassette seats onto */}
      {[-REEL_X, REEL_X].map((x) => (
        <mesh key={x} position={[x, -WELL_DEPTH + 0.3, 0]} castShadow>
          <cylinderGeometry args={[0.3, 0.34, 0.55, 24]} />
          <meshStandardMaterial color="#cfd4da" metalness={1} roughness={0.25} />
        </mesh>
      ))}
      <mesh position={[0, -WELL_DEPTH + 0.35, WELL_D / 2 - 0.55]} castShadow>
        <boxGeometry args={[1.3, 0.7, 0.5]} />
        <meshStandardMaterial color="#d9dde2" metalness={1} roughness={0.18} />
      </mesh>

      {/* chrome rim: a frame, never a slab across the opening */}
      {[
        { pos: [0, 0.02, -(WELL_D / 2 + 0.17)], size: [WELL_W + 0.8, 0.08, 0.34] },
        { pos: [0, 0.02, WELL_D / 2 + 0.17], size: [WELL_W + 0.8, 0.08, 0.34] },
        { pos: [-(WELL_W / 2 + 0.17), 0.02, 0], size: [0.34, 0.08, WELL_D] },
        { pos: [WELL_W / 2 + 0.17, 0.02, 0], size: [0.34, 0.08, WELL_D] },
      ].map((b, i) => (
        <RoundedBox
          key={i}
          args={b.size as [number, number, number]}
          radius={0.03}
          smoothness={3}
          position={b.pos as [number, number, number]}
          castShadow
        >
          <meshStandardMaterial color="#dfe4e9" roughnessMap={maps.chrome} roughness={1.4} metalness={1} envMapIntensity={1.1} />
        </RoundedBox>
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
        <Screw key={`${x},${z}`} position={[x, 0.01, z]} r={0.17} />
      ))}

      {/* brand line, along the right of the well */}
      <group position={[7.4, 0.012, -0.4]} scale={0.6}>
        <group rotation={[0, Math.PI / 2, 0]}>
          <Badge />
        </group>
      </group>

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
            brushed={maps.brushed}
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

/**
 * Post chain. The EffectComposer renders the scene with tone mapping OFF and
 * expects a ToneMapping effect in the chain; without one the HDR frame is
 * clipped straight to 8-bit, so every highlight (and Bloom's threshold) blows
 * out. That was the big white flare over the well at a 1080p canvas.
 */
function Post() {
  const small = useThree((s) => Math.min(s.size.width, s.size.height) < 520);
  return (
    <EffectComposer multisampling={small ? 0 : 4}>
      <N8AO aoRadius={0.9} distanceFalloff={0.6} intensity={2.4} quality={small ? 'performance' : 'high'} halfRes={small} denoiseSamples={8} denoiseRadius={10} />
      {/* threshold sits above anything the lit surfaces reach, so only the
          LEDs and the counter (toneMapped=false, driven well past 1.0) glow */}
      <Bloom intensity={0.45} luminanceThreshold={2.6} luminanceSmoothing={0.3} mipmapBlur />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <Vignette eskil={false} offset={0.35} darkness={0.45} />
      <Noise premultiply blendFunction={BlendFunction.SOFT_LIGHT} opacity={0.035} />
    </EffectComposer>
  );
}

export default function Deck(props: DeckProps) {
  return (
    <Canvas
      shadows={{ type: THREE.PCFSoftShadowMap }}
      dpr={[1, 2]}
      gl={{ antialias: false, alpha: true }}
      // near/far bracket the scene tightly. The camera never comes closer
      // than ~6 units, and the default 0.1 near plane spent most of the depth
      // buffer in front of it, leaving the label, screws and capstan holes
      // (3-6 thousandths of a unit off the shell) close to z-fighting on
      // phones, where the camera sits farther back and some GPUs have
      // shallower depth buffers.
      camera={{ fov: 34, position: [0, 16, 14], near: 1, far: 600 }}
    >
      <FitCamera cassetteIn={props.cassetteIn} />
      <Scene {...props} />
      <Post />
    </Canvas>
  );
}
