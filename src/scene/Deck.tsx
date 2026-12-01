import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { album } from '../data/album';
import { makeLabelTexture, makeTapeTexture } from './labelTexture';
import type { TapeDeck } from '../audio/useTapeDeck';

// ---- cassette geometry (1 unit = 10mm, a real cassette is 100 × 63.5 × 12) --
const SHELL_W = 10;
const SHELL_D = 6.35;
const SHELL_T = 1.15;
const REEL_X = 2.3;
const HUB_R = 0.62;
const PACK_R_MAX = 1.95;
const TAPE_SPEED = 2.2; // units per second, constant linear tape speed

// ---- deck geometry ---------------------------------------------------------
const DECK_W = 20;
const DECK_D = 13;
const DECK_H = 3.2;
const WELL_W = 11.4;
const WELL_D = 7.8;
const WELL_DEPTH = 1.3;

const pluck = (p: number) => Math.max(0, Math.min(1, p));

/** Tape pack radius for a given wound fraction — area is conserved. */
function packRadius(fraction: number) {
  const f = pluck(fraction);
  return Math.sqrt(HUB_R * HUB_R + f * (PACK_R_MAX * PACK_R_MAX - HUB_R * HUB_R));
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
      {/* tape pack */}
      <mesh ref={packRef} castShadow>
        <cylinderGeometry args={[1, 1, 0.5, 48]} />
        <meshStandardMaterial map={tape} color="#8a7c72" roughness={0.82} metalness={0.05} />
      </mesh>
      {/* hub, spinning with the pack */}
      <group ref={spinRef}>
        <mesh position={[0, 0.06, 0]}>
          <cylinderGeometry args={[HUB_R, HUB_R, 0.66, 28]} />
          <meshStandardMaterial color="#e8e2d4" roughness={0.45} />
        </mesh>
        {teeth.map((a, i) => (
          <mesh key={i} position={[Math.cos(a) * 0.38, 0.24, Math.sin(a) * 0.38]} rotation={[0, -a, 0]}>
            <boxGeometry args={[0.26, 0.1, 0.11]} />
            <meshStandardMaterial color="#cfc7b6" roughness={0.5} />
          </mesh>
        ))}
        <mesh position={[0, 0.28, 0]}>
          <cylinderGeometry args={[0.17, 0.17, 0.08, 20]} />
          <meshStandardMaterial color="#8f8677" roughness={0.6} />
        </mesh>
      </group>
    </group>
  );
}

/** The cassette: shell, two reels, and a label on each face. */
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
  const group = useRef<THREE.Group>(null);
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

    if (packA.current) {
      packA.current.scale.set(lr, 1, lr);
    }
    if (packB.current) {
      packB.current.scale.set(rr, 1, rr);
    }

    if (playing) {
      const step = Math.min(dt, 0.05);
      if (spinA.current) spinA.current.rotation.y += direction * (TAPE_SPEED / lr) * step;
      if (spinB.current) spinB.current.rotation.y += direction * (TAPE_SPEED / rr) * step;
    }
  });

  const shellMat = (
    <meshStandardMaterial color="#3a3f47" roughness={0.42} metalness={0.22} transparent opacity={0.94} />
  );

  return (
    <group ref={group}>
      <group rotation={[flipped ? Math.PI : 0, 0, 0]}>
        {/* side walls — the two label planes form the faces, exactly like a real
            tape, so there is no solid plate to occlude the label when flipped */}
        <mesh position={[0, 0, -SHELL_D / 2 + 0.11]}>
          <boxGeometry args={[SHELL_W, SHELL_T, 0.22]} />
          {shellMat}
        </mesh>
        <mesh position={[0, 0, SHELL_D / 2 - 0.11]}>
          <boxGeometry args={[SHELL_W, SHELL_T, 0.22]} />
          {shellMat}
        </mesh>
        <mesh position={[-SHELL_W / 2 + 0.11, 0, 0]}>
          <boxGeometry args={[0.22, SHELL_T, SHELL_D - 0.44]} />
          {shellMat}
        </mesh>
        <mesh position={[SHELL_W / 2 - 0.11, 0, 0]}>
          <boxGeometry args={[0.22, SHELL_T, SHELL_D - 0.44]} />
          {shellMat}
        </mesh>

        {/* reels */}
        <Reel x={-REEL_X} packRef={packA} spinRef={spinA} />
        <Reel x={REEL_X} packRef={packB} spinRef={spinB} />

        {/* labels: side A face up, side B face down */}
        <mesh position={[0, SHELL_T / 2, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[SHELL_W, SHELL_D]} />
          <meshStandardMaterial
            map={labelA}
            transparent
            alphaTest={0.5}
            roughness={0.85}
            side={THREE.FrontSide}
          />
        </mesh>
        <mesh position={[0, -SHELL_T / 2, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <planeGeometry args={[SHELL_W, SHELL_D]} />
          <meshStandardMaterial
            map={labelB}
            transparent
            alphaTest={0.5}
            roughness={0.85}
            side={THREE.FrontSide}
          />
        </mesh>
      </group>
    </group>
  );
}

/** A chunky transport key that depresses when active. */
function TransportKey({
  x,
  active,
  accent,
  onPress,
}: {
  x: number;
  active: boolean;
  accent?: boolean;
  onPress: () => void;
}) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (!ref.current) return;
    const target = active ? -0.22 : 0;
    ref.current.position.y += (target - ref.current.position.y) * Math.min(1, dt * 14);
  });
  return (
    <group position={[x, 0, 0]}>
      <group ref={ref} onClick={(e) => { e.stopPropagation(); onPress(); }}>
        <mesh castShadow>
          <boxGeometry args={[1.5, 0.34, 1.5]} />
          <meshStandardMaterial
            color={accent ? '#c9d2dc' : '#8e97a3'}
            roughness={0.35}
            metalness={0.55}
          />
        </mesh>
        <mesh position={[0, 0.18, 0]}>
          <boxGeometry args={[1.16, 0.05, 1.16]} />
          <meshStandardMaterial color="#6d757f" roughness={0.4} metalness={0.5} />
        </mesh>
      </group>
      <mesh position={[0, 0.02, 0.86]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.3, 0.42]} />
        <meshBasicMaterial color={active && accent ? '#8dffb4' : '#2b3038'} />
      </mesh>
      <mesh position={[0, 0.03, 0.86]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.9, 0.1]} />
        <meshBasicMaterial color={active ? '#8dffb4' : '#59616d'} />
      </mesh>
      <mesh position={[0, 0.03, 0.62]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.5, 0.06]} />
        <meshBasicMaterial color="#59616d" />
      </mesh>
    </group>
  );
}

/** Mechanical 4-digit counter, drawn to a small canvas texture. */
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
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    const text = `${String(m).padStart(2, '0')}${String(s).padStart(2, '0')}`;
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

/** Decorative VU needles that bounce while the tape runs. */
function VuMeters({ playing }: { playing: boolean }) {
  const bars = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!bars.current) return;
    const t = state.clock.elapsedTime;
    const level = playing ? 0.35 + 0.55 * Math.abs(Math.sin(t * 2.1) * Math.sin(t * 5.3)) : 0.04;
    bars.current.children.forEach((child, i) => {
      const jitter = playing ? 0.85 + 0.3 * Math.abs(Math.sin(t * 7 + i)) : 1;
      child.scale.y = Math.max(0.02, level * jitter);
    });
  });
  return (
    <group position={[0, 0.02, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <planeGeometry args={[4.6, 1.5]} />
        <meshBasicMaterial color="#0d1117" />
      </mesh>
      <group ref={bars} position={[0, 0.01, 0]}>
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

  // out of the deck the cassette hovers above the well, tipped towards the
  // viewer; inserting it lowers and levels it into the well
  useFrame((state, dt) => {
    if (!cassette.current) return;
    const bob = cassetteIn ? 0 : Math.sin(state.clock.elapsedTime * 1.4) * 0.16;
    const targetY = (cassetteIn ? -0.45 : 5.1) + bob;
    const targetZ = cassetteIn ? 0 : 1.3;
    const targetRX = cassetteIn ? 0 : -0.22;
    const k = Math.min(1, dt * 3.4);
    cassette.current.position.y += (targetY - cassette.current.position.y) * k;
    cassette.current.position.z += (targetZ - cassette.current.position.z) * k;
    cassette.current.rotation.x += (targetRX - cassette.current.rotation.x) * k;
  });

  return (
    <>
      <ambientLight intensity={0.55} />
      <directionalLight position={[6, 12, 8]} intensity={1.5} castShadow />
      <directionalLight position={[-8, 6, -6]} intensity={0.5} />
      <pointLight position={[0, 5, 4]} intensity={18} color="#8dffb4" distance={16} />

      {/* deck floor */}
      <mesh position={[0, -DECK_H / 2 - WELL_DEPTH, 0]} receiveShadow>
        <boxGeometry args={[DECK_W, DECK_H, DECK_D]} />
        <meshStandardMaterial color="#1b2028" roughness={0.62} metalness={0.35} />
      </mesh>

      {/* well walls: a rim around the cassette */}
      {[
        { pos: [-(WELL_W / 2 + (DECK_W - WELL_W) / 4), -WELL_DEPTH / 2, 0], size: [(DECK_W - WELL_W) / 2, WELL_DEPTH, DECK_D] },
        { pos: [(WELL_W / 2 + (DECK_W - WELL_W) / 4), -WELL_DEPTH / 2, 0], size: [(DECK_W - WELL_W) / 2, WELL_DEPTH, DECK_D] },
        { pos: [0, -WELL_DEPTH / 2, -(WELL_D / 2 + (DECK_D - WELL_D) / 4)], size: [WELL_W, WELL_DEPTH, (DECK_D - WELL_D) / 2] },
        { pos: [0, -WELL_DEPTH / 2, WELL_D / 2 + (DECK_D - WELL_D) / 4], size: [WELL_W, WELL_DEPTH, (DECK_D - WELL_D) / 2] },
      ].map((w, i) => (
        <mesh key={i} position={w.pos as [number, number, number]} receiveShadow castShadow>
          <boxGeometry args={w.size as [number, number, number]} />
          <meshStandardMaterial color="#232a33" roughness={0.55} metalness={0.4} />
        </mesh>
      ))}

      {/* chrome rim around the well mouth. A frame, not a slab: a solid plate
          here would sit between the reels and the label and hide them. */}
      {[
        { pos: [0, 0.02, -(WELL_D / 2 + 0.15)], size: [WELL_W + 0.6, 0.06, 0.3] },
        { pos: [0, 0.02, WELL_D / 2 + 0.15], size: [WELL_W + 0.6, 0.06, 0.3] },
        { pos: [-(WELL_W / 2 + 0.15), 0.02, 0], size: [0.3, 0.06, WELL_D] },
        { pos: [WELL_W / 2 + 0.15, 0.02, 0], size: [0.3, 0.06, WELL_D] },
      ].map((b, i) => (
        <mesh key={i} position={b.pos as [number, number, number]}>
          <boxGeometry args={b.size as [number, number, number]} />
          <meshStandardMaterial color="#7d868f" roughness={0.3} metalness={0.8} />
        </mesh>
      ))}

      {/* back strip: counter + VU */}
      <group position={[0, 0.02, -(WELL_D / 2 + (DECK_D - WELL_D) / 4)]}>
        <group position={[-5.4, 0, 0]}>
          <Counter elapsedRef={elapsedRef} />
        </group>
        <group position={[4.2, 0, 0]}>
          <VuMeters playing={playing} />
        </group>
      </group>

      {/* front strip: transport keys */}
      <group position={[0, 0.18, WELL_D / 2 + (DECK_D - WELL_D) / 4]}>
        {[
          { label: 'REW', x: -5.1, active: false, onPress: () => deck.prev() },
          { label: 'PLAY', x: -3.0, active: playing, accent: true, onPress: () => onTransport('play') },
          { label: 'FF', x: -0.9, active: false, onPress: () => deck.next() },
          { label: 'STOP', x: 1.4, active: deck.status === 'stopped', onPress: () => onTransport('stop') },
          { label: 'EJECT', x: 3.6, active: !cassetteIn, onPress: () => onTransport('eject') },
          { label: 'FLIP', x: 5.8, active: flipped, onPress: () => onTransport('flip') },
        ].map((k) => (
          <TransportKey
            key={k.label}
            x={k.x}
            active={k.active}
            accent={k.accent}
            onPress={k.onPress}
          />
        ))}
      </group>

      {/* the cassette */}
      <group ref={cassette} position={[0, 5.1, 1.3]}>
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
      shadows
      dpr={[1, 2]}
      camera={{ position: [0, 14.5, 12.5], fov: 34 }}
      onCreated={({ camera }) => camera.lookAt(0, -0.6, 0.5)}
      gl={{ antialias: true, alpha: true }}
    >
      <Scene {...props} />
    </Canvas>
  );
}
