import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { DoubleSide, MOUSE, TOUCH, Vector3, type Camera, type Group } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { PilotInput, Telemetry } from './pilot';
import { ROV_CEILING, type RovState } from './rovState';
import type { CameraState } from './SiteScene';

/** Vitesse de pointe en m/s, pivot en rad/s, montée/descente en m/s. */
const SPEED = 18;
const TURN = 1.6;
const LIFT = 10.8;
/** Avance et montée prennent leur régime en un quart de seconde, le pivot presque aussitôt. */
const RESPONSE = 4.5;
const TURN_RESPONSE = 14;
/** Le ROV reste à 0,7 m du fond, et au plus à ROV_CEILING au-dessus de l'eau. */
const BOTTOM = 0.7;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Un pas de pilotage. Contrairement à un hélicoptère, les moteurs verticaux d'un ROV sont
 * indépendants : monter ou descendre va aussi vite qu'on avance ou non.
 */
function stepRov(s: RovState, inp: PilotInput, dt: number, ground: (x: number, z: number) => number, lim: number) {
  if (Math.abs(inp.fwd) + Math.abs(inp.turn) + Math.abs(inp.lift) > 0.02) s.goal = null;
  if (inp.step) {
    const pos = s.pos.clone();
    // Borné comme le ROV lui-même, sinon le but hors d'atteinte ne se terminerait jamais.
    pos.y = Math.min(Math.max(pos.y + inp.step, ground(pos.x, pos.z) + BOTTOM), ROV_CEILING);
    s.goal = { pos, heading: s.heading };
    inp.step = 0;
  }
  if (s.goal) {
    const k = 1 - Math.exp(-1.6 * dt);
    s.pos.lerp(s.goal.pos, k);
    const dh = wrap(s.goal.heading - s.heading);
    s.heading += dh * k;
    s.speed = s.yawRate = s.vy = 0;
    if (s.pos.distanceTo(s.goal.pos) < 0.05 && Math.abs(dh) < 0.01) s.goal = null;
  } else {
    const a = 1 - Math.exp(-RESPONSE * dt);
    s.speed += (inp.fwd * SPEED - s.speed) * a;
    s.yawRate += (inp.turn * TURN - s.yawRate) * (1 - Math.exp(-TURN_RESPONSE * dt));
    s.vy += (inp.lift * LIFT - s.vy) * a;
    s.heading = wrap(s.heading + s.yawRate * dt);
    s.pos.x += Math.sin(s.heading) * s.speed * dt;
    s.pos.z -= Math.cos(s.heading) * s.speed * dt;
    s.pos.y += s.vy * dt;
  }
  s.pos.x = Math.min(lim, Math.max(-lim, s.pos.x));
  s.pos.z = Math.min(lim, Math.max(-lim, s.pos.z));
  // Contre une paroi, le ROV glisse vers le haut au lieu d'entrer dans la roche.
  s.pos.y = Math.min(Math.max(s.pos.y, ground(s.pos.x, s.pos.z) + BOTTOM), ROV_CEILING);
}

const delta = new Vector3();
const offset = new Vector3();

/** La caméra suit le ROV ; quand on pilote sans la tenir, elle revient doucement derrière lui. */
function chase(camera: Camera, c: OrbitControlsImpl, s: RovState, prev: Vector3, recenter: boolean, dt: number, ground: (x: number, z: number) => number) {
  camera.position.add(delta.subVectors(s.pos, prev));
  c.target.copy(s.pos);
  if (recenter) {
    offset.subVectors(camera.position, c.target);
    const phi = wrap(-s.heading - Math.atan2(offset.x, offset.z)) * (1 - Math.exp(-6 * dt));
    const x = offset.x * Math.cos(phi) + offset.z * Math.sin(phi);
    offset.z = -offset.x * Math.sin(phi) + offset.z * Math.cos(phi);
    offset.x = x;
    camera.position.copy(c.target).add(offset);
  }
  c.update();
  camera.position.y = Math.max(camera.position.y, ground(camera.position.x, camera.position.z) + 0.6);
  camera.lookAt(c.target);
}

/** Caméra posée derrière le ROV, un peu au-dessus. */
function behind(camera: Camera, c: OrbitControlsImpl, s: RovState) {
  c.target.copy(s.pos);
  camera.position.set(s.pos.x - Math.sin(s.heading) * 4.2, s.pos.y + 1.4, s.pos.z + Math.cos(s.heading) * 4.2);
  camera.lookAt(c.target);
  c.update();
}

function placeModel(group: Group, s: RovState, t: number) {
  group.position.copy(s.pos);
  group.position.y += Math.sin(t * 1.3) * 0.03;
  group.rotation.set(-s.speed * 0.03 + s.vy * 0.04, -s.heading, -s.yawRate * 0.12, 'YXZ');
}

/**
 * Le pilotage en immersion : le ROV, ses moteurs, la caméra qui le suit. Un doigt sur la vue
 * tourne autour du ROV, deux doigts rapprochent ou éloignent la caméra.
 */
export function RovRig({
  stateRef,
  pilotRef,
  telemetryRef,
  ground,
  half,
  onCamera,
}: {
  stateRef: React.RefObject<RovState>;
  pilotRef: React.RefObject<PilotInput>;
  telemetryRef: React.RefObject<Telemetry>;
  ground: (x: number, z: number) => number;
  half: number;
  onCamera?: (s: CameraState) => void;
}) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const modelRef = useRef<Group>(null);
  const draggingRef = useRef(false);
  const prevRef = useRef(new Vector3());
  const lastRef = useRef('');
  const snappedRef = useRef(false);
  const { camera } = useThree();

  useFrame(({ clock }, rawDt) => {
    const c = controlsRef.current;
    const s = stateRef.current;
    if (!c || !s.placed) return;
    // À l'arrivée en immersion (ou au retour de la carte), la caméra se place d'abord derrière le ROV.
    if (!snappedRef.current) {
      snappedRef.current = true;
      behind(camera, c, s);
    }
    const dt = Math.min(rawDt, 0.05);
    const inp = pilotRef.current;
    prevRef.current.copy(s.pos);
    const wasAuto = s.goal !== null;
    stepRov(s, inp, dt, ground, half - 2);
    const steering = Math.abs(inp.fwd) > 0.05 || Math.abs(inp.turn) > 0.05 || wasAuto;
    chase(camera, c, s, prevRef.current, steering && !draggingRef.current, dt, ground);
    if (modelRef.current) placeModel(modelRef.current, s, clock.elapsedTime);

    const heading = Math.round(((s.heading * 180) / Math.PI + 360) % 360);
    // Profondeur négative : au-dessus de l'eau.
    const depth = -s.pos.y;
    Object.assign(telemetryRef.current, { x: s.pos.x, y: -s.pos.z, heading, depth });
    if (onCamera) {
      const key = `${heading}/${Math.round(depth)}`;
      if (key !== lastRef.current) {
        lastRef.current = key;
        onCamera({ heading, depth: Math.round(depth) });
      }
    }
  });

  return (
    <>
      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        dampingFactor={0.12}
        enablePan={false}
        minDistance={1.6}
        maxDistance={40}
        maxPolarAngle={Math.PI * 0.85}
        rotateSpeed={0.6}
        touches={{ ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_ROTATE }}
        mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }}
        onStart={() => (draggingRef.current = true)}
        onEnd={() => (draggingRef.current = false)}
      />
      <RovModel ref={modelRef} />
    </>
  );
}

/**
 * Un petit ROV d'inspection (≈ 70 cm), dessiné en volumes simples, tourné vers -Z : flotteur jaune,
 * caisson et hublot de caméra, deux propulseurs arrière, un vertical, deux phares.
 */
function RovModel({ ref }: { ref: React.Ref<Group> }) {
  const frame = '#2b3038';
  return (
    <group ref={ref}>
      <mesh position={[0, 0.17, 0]}>
        <boxGeometry args={[0.56, 0.17, 0.7]} />
        <meshLambertMaterial color="#ffc21a" />
      </mesh>
      <mesh position={[0, 0.27, 0.02]}>
        <cylinderGeometry args={[0.075, 0.075, 0.06, 20]} />
        <meshLambertMaterial color={frame} />
      </mesh>
      <mesh position={[0, 0, 0]} rotation-x={Math.PI / 2}>
        <cylinderGeometry args={[0.09, 0.09, 0.46, 20]} />
        <meshLambertMaterial color="#a7b0ba" />
      </mesh>
      <mesh position={[0, 0, -0.24]}>
        <sphereGeometry args={[0.088, 20, 12]} />
        <meshLambertMaterial color="#bfe6f2" transparent opacity={0.75} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side}>
          <mesh position={[side * 0.27, -0.15, 0]}>
            <boxGeometry args={[0.04, 0.04, 0.78]} />
            <meshLambertMaterial color={frame} />
          </mesh>
          {[-0.3, 0.3].map((z) => (
            <mesh key={z} position={[side * 0.27, -0.03, z]}>
              <boxGeometry args={[0.035, 0.24, 0.035]} />
              <meshLambertMaterial color={frame} />
            </mesh>
          ))}
          <mesh position={[side * 0.31, 0.02, 0.3]} rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[0.07, 0.07, 0.14, 18, 1, true]} />
            <meshLambertMaterial color={frame} side={DoubleSide} />
          </mesh>
          <mesh position={[side * 0.17, 0.03, -0.36]}>
            <boxGeometry args={[0.07, 0.05, 0.03]} />
            <meshBasicMaterial color="#fffbe8" />
          </mesh>
        </group>
      ))}
    </group>
  );
}
