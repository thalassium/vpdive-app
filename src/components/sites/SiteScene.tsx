import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Line, MapControls, OrbitControls } from '@react-three/drei';
import { BuoyTag } from './BuoyTag';
import { DoubleSide, MOUSE, type Object3D, PerspectiveCamera, TOUCH, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { depthAt, heightAt, type Pt } from '../../lib/diveRoute';
import type { PilotInput, Telemetry } from './pilot';
import { RovRig } from './Rov';
import { newRovState, ROV_CEILING, type RovState } from './rovState';
import { siteBuoys, type SiteData } from './siteData';
import { terrainGeometry, toScene } from './terrainMesh';
import { bindTerrain, boulders, contourLabels, disposeLabels, disposeMesh, gorgons, habitatTexture, heightTexture, marineSnow, posidoniaMaterials, seabedMaterial, setDiveMode, surfaceMaterial, tickWater, waterDomeMaterial } from './underwater';

/** 'dive' : sous l'eau, à hauteur de plongeur. 'top' : la carte vue de dessus, pour tracer. */
export type SceneView = 'dive' | 'top';

export interface CameraState {
  /** Cap de visée en degrés (0 = vers le nord). */
  heading: number;
  /** Profondeur de la caméra en mètres (immersion). */
  depth: number;
}

interface Props {
  data: SiteData;
  view: SceneView;
  route: Pt[];
  /** Mode tracé : un toucher (sans glisser) sur le fond ajoute un point. */
  tracing: boolean;
  onAddPoint: (p: Pt) => void;
  /** Segment suivi (mode suivi), null sinon. */
  followLeg: number | null;
  /** Change à chaque « Recentrer » : la caméra repart vers sa position de départ. */
  resetKey: number;
  onCamera?: (s: CameraState) => void;
  /** Commandes du ROV (stick, glissière, clavier), lues à chaque image. */
  pilotRef: React.RefObject<PilotInput>;
  /** Position du ROV pour la mini-carte. */
  telemetryRef: React.RefObject<Telemetry>;
  /** La bouée choisie (index dans les bouées du site) : le ROV y démarre, 3 m au-dessus de l'eau. */
  buoy: number;
  onPickBuoy: (i: number) => void;
}


/** Marge sous la surface pour les destinations du ROV dans l'eau. */
const SURFACE_MARGIN = 0.8;

/**
 * Un site de plongée en 3D, à l'échelle 1 (pas d'exagération) : ce qu'on voit est ce que le
 * plongeur trouvera. En immersion, on pilote un ROV (stick et glissière de l'écran) que la caméra
 * suit ; un toucher sur le fond l'y emmène.
 */
export function SiteScene(props: Props) {
  const probe = useRef<HTMLDivElement>(null);
  // La sonde de la carte (souris seulement) : la profondeur sous le pointeur, sans rendu React ; null la cache.
  const showProbe = (at: { depth: number; x: number; y: number } | null) => {
    const t = probe.current;
    if (!t) return;
    t.style.display = at ? '' : 'none';
    if (!at) return;
    t.textContent = `${Math.round(at.depth)} m`;
    // Placée dans le cadre de la carte (son parent positionné), à côté du pointeur.
    const box = t.offsetParent!.getBoundingClientRect();
    t.style.left = `${at.x - box.left}px`;
    t.style.top = `${at.y - box.top}px`;
  };
  useEffect(() => void (probe.current && (probe.current.style.display = 'none')), [props.view, props.tracing]);
  return (
    <>
    <Canvas
      dpr={[1, 1.75]}
      camera={{ fov: 60, near: 0.2, far: 3000, position: [0, 60, 60] }}
      gl={{ antialias: true }}
      style={{ background: props.view === 'dive' ? '#0b3a52' : '#dfe9f2', touchAction: 'none' }}
    >
      <Scene {...props} showProbe={showProbe} />
    </Canvas>
    {/* Sonde de la carte : suit le pointeur de la souris, posée hors de la scène. */}
    <div ref={probe} style={{ display: 'none' }} className="absolute z-10 pointer-events-none ml-3 -mt-7 whitespace-nowrap rounded-full bg-white/90 px-2 py-0.5 text-xs font-semibold tabular-nums text-ink shadow-card" />
    </>
  );
}

function Scene({ data, view, route, tracing, onAddPoint, followLeg, resetKey, onCamera, pilotRef, telemetryRef, buoy, onPickBuoy, showProbe }: Props & { showProbe: (at: { depth: number; x: number; y: number } | null) => void }) {
  const { terrain, meta } = data;
  const dive = view === 'dive';
  const geometry = useMemo(() => terrainGeometry(terrain), [terrain]);
  const seabed = useMemo(() => seabedMaterial(), []);
  const dome = useMemo(() => waterDomeMaterial(), []);
  const surface = useMemo(() => surfaceMaterial(), []);
  const snow = useMemo(() => marineSnow(), []);
  const fans = useMemo(() => gorgons(terrain), [terrain]);
  const yellowFans = useMemo(() => gorgons(terrain, 'yellow'), [terrain]);
  const rocks = useMemo(() => boulders(terrain), [terrain]);
  const depthTags = useMemo(() => contourLabels(terrain), [terrain]);
  useEffect(() => () => disposeLabels(depthTags), [depthTags]);
  const half = ((meta.size - 1) * meta.spacing) / 2;
  const habitat = useMemo(() => habitatTexture(terrain), [terrain]);
  const heights = useMemo(() => heightTexture(terrain), [terrain]);
  const meadow = useMemo(() => posidoniaMaterials(habitat, half), [habitat, half]);
  useEffect(() => bindTerrain(seabed, habitat, heights, half, meta.size), [seabed, habitat, heights, half, meta.size]);
  useEffect(() => () => heights.dispose(), [heights]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => habitat.dispose(), [habitat]);
  useEffect(() => () => meadow.forEach((m) => m.dispose()), [meadow]);
  useEffect(() => () => disposeMesh(rocks), [rocks]);
  useEffect(
    () => () => {
      for (const m of [seabed, dome, surface, snow.material]) m.dispose();
      snow.geometry.dispose();
    },
    [seabed, dome, surface, snow],
  );
  useEffect(() => () => disposeMesh(fans), [fans]);
  useEffect(() => () => disposeMesh(yellowFans), [yellowFans]);

  const { scene, gl } = useThree();
  const domeRef = useRef<Object3D | null>(null);
  const snowRef = useRef<Object3D | null>(null);
  useEffect(() => setDiveMode(scene, seabed, dive), [dive, scene, seabed]);

  // Chaque image : temps, position de la caméra, couleur de l'eau à sa profondeur.
  useFrame(({ camera, clock }) =>
    tickWater({ seabed, dome, surface, snow: snow.material, meadow, dome3d: domeRef.current, snow3d: snowRef.current, fog: scene.fog }, camera.position, clock.elapsedTime, gl.domElement.height, dive),
  );

  const ground = (p: Pt) => heightAt(terrain, p) ?? meta.min;
  const groundXZ = (x: number, z: number) => ground({ x, y: -z });
  const buoys = useMemo(() => siteBuoys(meta), [meta]);
  const start = buoys[Math.min(buoy, buoys.length - 1)]!;
  const rovRef = useRef<RovState>(newRovState());
  const startRef = useRef<Pt | null>(null);
  const askedRef = useRef<{ resetKey: number; followLeg: number | null } | null>(null);

  // Où va le ROV : à la bouée choisie (Recentrer y ramène), ou derrière le départ du segment suivi.
  // Une autre bouée choisie : il y est posé d'un coup ; sinon il s'y rend. Passer par la carte et
  // revenir ne le déplace pas : il reprend là où on l'a laissé.
  useEffect(() => {
    if (!dive) return;
    const asked = askedRef.current;
    const same = rovRef.current.placed && startRef.current === start;
    if (same && asked && asked.resetKey === resetKey && asked.followLeg === followLeg) return;
    askedRef.current = { resetKey, followLeg };
    const goal = rovGoal(ground, start, route, followLeg);
    if (same) rovRef.current.goal = goal;
    else Object.assign(rovRef.current, { pos: goal.pos.clone(), heading: goal.heading, speed: 0, yawRate: 0, vy: 0, goal: null, placed: true });
    startRef.current = start;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancé par la vue, Recentrer, le segment suivi et la bouée
  }, [view, resetKey, followLeg, start]);

  // Un toucher franc (déplacement < 6 px) sur le fond : un point du parcours en mode tracé,
  // sinon, en immersion, on nage jusque-là.
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return;
    if (tracing) {
      e.stopPropagation();
      onAddPoint({ x: Math.round(e.point.x * 10) / 10, y: Math.round(-e.point.z * 10) / 10 });
    } else if (dive) {
      e.stopPropagation();
      rovRef.current.goal = goTo(rovRef.current, e.point);
    }
  };

  // Le parcours épouse le relief, 0,8 m au-dessus du fond, un point tous les 2 m.
  const line = useMemo(() => {
    const pts: [number, number, number][] = [];
    route.forEach((to, i) => {
      if (i === 0) return void pts.push(toScene(to, ground(to) + 0.8));
      const from = route[i - 1]!;
      const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 2));
      for (let k = 1; k <= n; k++) {
        const p = { x: from.x + ((to.x - from.x) * k) / n, y: from.y + ((to.y - from.y) * k) / n };
        pts.push(toScene(p, ground(p) + 0.8));
      }
    });
    return pts;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ground ne dépend que du relief
  }, [route, terrain]);

  const onProbe = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.pointerType !== 'mouse') return;
    // Fond non relevé ou hors de l'eau : rien à sonder.
    const d = depthAt(terrain, { x: e.point.x, y: -e.point.z });
    showProbe(d ? { depth: d, x: e.nativeEvent.clientX, y: e.nativeEvent.clientY } : null);
  };
  const hideProbe = () => showProbe(null);

  const extent = (meta.size - 1) * meta.spacing;
  return (
    <>
      {dive ? (
        <>
          <RovRig stateRef={rovRef} pilotRef={pilotRef} telemetryRef={telemetryRef} ground={groundXZ} half={extent / 2} onCamera={onCamera} />
          <DiveFov />
        </>
      ) : (
        <CameraRig resetKey={resetKey} route={route} followLeg={followLeg} ground={ground} buoys={buoys} onCamera={onCamera} />
      )}
      <mesh geometry={geometry} material={seabed} onClick={onClick} onPointerMove={dive ? undefined : onProbe} onPointerOut={dive ? undefined : hideProbe} />

      {dive ? (
        <>
          <mesh ref={domeRef} material={dome} renderOrder={-1} frustumCulled={false}>
            <sphereGeometry args={[1500, 32, 16]} />
          </mesh>
          <mesh rotation-x={-Math.PI / 2} material={surface} renderOrder={2}>
            <planeGeometry args={[3000, 3000]} />
          </mesh>
          <points ref={snowRef} geometry={snow.geometry} material={snow.material} frustumCulled={false} renderOrder={3} />
          {fans && <primitive object={fans} />}
          {yellowFans && <primitive object={yellowFans} />}
          {rocks && <primitive object={rocks} />}
          <primitive object={depthTags} />
          {meadow.map((m, i) => (
            <mesh key={i} geometry={geometry} material={m} renderOrder={1} />
          ))}
          {/* Pour les blocs : la lumière du jour qui descend, et le bleu de l'eau tout autour. */}
          <hemisphereLight args={['#c9e6ec', '#3b5a62', 1.2]} />
          <directionalLight position={[-35, 100, -25]} intensity={1.2} />
        </>
      ) : (
        // La surface sur la carte : un voile à peine teinté, pour situer le zéro sans cacher le fond.
        <mesh rotation-x={-Math.PI / 2} position-y={0.02} renderOrder={1}>
          <planeGeometry args={[extent, extent]} />
          <meshBasicMaterial color="#7fc6d6" transparent opacity={0.16} depthWrite={false} side={DoubleSide} />
        </mesh>
      )}

      {line.length > 1 && <Line points={line} color="#f2b233" lineWidth={dive ? 3 : 4} transparent opacity={dive ? 0.9 : 1} />}
      {/* Les bouées d'amarrage : un bout du fond jusqu'à la surface, la bouée blanche, son nom (touchable). */}
      {buoys.map((b, i) => {
        const bottom = ground(b);
        const depth = depthAt(terrain, b);
        const label = depth ? `${b.label} · ${Math.round(depth)} m` : b.label;
        const pick = (e: ThreeEvent<MouseEvent>) => {
          if (tracing || e.delta > 6) return;
          e.stopPropagation();
          onPickBuoy(i);
        };
        return (
          <group key={`${b.label}-${b.x}-${b.y}`} position={toScene(b, 0)}>
            {bottom < 0 && (
              <mesh position-y={bottom / 2}>
                <cylinderGeometry args={[0.03, 0.03, -bottom, 6]} />
                <meshLambertMaterial color="#d8d2bf" />
              </mesh>
            )}
            <mesh position-y={0.15} onClick={pick}>
              <cylinderGeometry args={[0.18, 0.55, 0.9, 20]} />
              <meshLambertMaterial color={i === buoy ? '#ffffff' : '#eef1f4'} />
            </mesh>
            <group position-y={dive ? 1.2 : 2}>
              <BuoyTag label={label} chosen={i === buoy} height={dive ? 0.04 : 0.034} onPick={pick} />
            </group>
          </group>
        );
      })}
    </>
  );
}

/**
 * Un tombant marqué proche du mouillage (à moins de 150 m, la distance pèse autant que la pente),
 * entre 12 et 40 m (pente mesurée sur 8 m, pour viser une vraie paroi et non un caillou).
 */
function bestWall(ground: (p: Pt) => number, site: Pt): { wall: Pt } {
  let best = { wall: site, score: -1 };
  for (let dx = -150; dx <= 150; dx += 4) {
    for (let dy = -150; dy <= 150; dy += 4) {
      const p = { x: site.x + dx, y: site.y + dy };
      const h = ground(p);
      if (h > -12 || h < -40) continue;
      const gx = (ground({ x: p.x + 4, y: p.y }) - ground({ x: p.x - 4, y: p.y })) / 8;
      const gy = (ground({ x: p.x, y: p.y + 4 }) - ground({ x: p.x, y: p.y - 4 })) / 8;
      const slope = Math.hypot(gx, gy);
      const score = slope - Math.hypot(dx, dy) / 70;
      if (slope > 0.3 && score > best.score) best = { wall: p, score };
    }
  }
  return best;
}

/** Cap (radians, sens horaire depuis le nord du quadrillage) d'un déplacement dans le repère du site. */
const bearingOf = (dx: number, dy: number) => Math.atan2(dx, dy);

/**
 * Destination du ROV. Suivi : 3 m derrière le départ du segment, 2 m au-dessus du fond, tourné vers
 * l'arrivée. Sinon : à la bouée choisie, 3 m au-dessus de l'eau, tourné vers le tombant le plus proche.
 */
function rovGoal(ground: (p: Pt) => number, start: Pt, route: Pt[], followLeg: number | null): { pos: Vector3; heading: number } {
  const at = (p: Pt, y: number) => new Vector3(...toScene(p, Math.min(y, -SURFACE_MARGIN)));
  const a = followLeg !== null ? route[followLeg] : undefined;
  const b = followLeg !== null ? route[followLeg + 1] : undefined;
  if (a && b) {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const back = { x: a.x - ((b.x - a.x) / len) * 3, y: a.y - ((b.y - a.y) / len) * 3 };
    return { pos: at(back, Math.max(ground(back), ground(a)) + 2), heading: bearingOf(b.x - a.x, b.y - a.y) };
  }
  const { wall } = bestWall(ground, start);
  const toWall = Math.hypot(wall.x - start.x, wall.y - start.y) > 1;
  return { pos: new Vector3(...toScene(start, ROV_CEILING)), heading: toWall ? bearingOf(wall.x - start.x, wall.y - start.y) : 0 };
}

/** Un toucher sur le fond : le ROV s'y rend, 2 m au-dessus, tourné dans le sens du trajet. */
function goTo(rov: RovState, point: Vector3): { pos: Vector3; heading: number } {
  const pos = point.clone().setY(Math.min(point.y + 2, -SURFACE_MARGIN));
  const dx = pos.x - rov.pos.x;
  const dy = -(pos.z - rov.pos.z);
  return { pos, heading: Math.hypot(dx, dy) > 0.5 ? bearingOf(dx, dy) : rov.heading };
}

/**
 * La caméra de la carte : vue de dessus, nord en haut, cadrée sur les bouées ; en suivi, en
 * surplomb derrière le départ du segment. Un geste de l'utilisateur interrompt toute animation.
 */
function CameraRig({
  resetKey,
  route,
  followLeg,
  ground,
  buoys,
  onCamera,
}: {
  resetKey: number;
  route: Pt[];
  followLeg: number | null;
  ground: (p: Pt) => number;
  buoys: Pt[];
  onCamera?: (s: CameraState) => void;
}) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera, size } = useThree();
  const goalRef = useRef<{ pos: Vector3; target: Vector3; speed: number } | null>(null);
  const lastRef = useRef('');

  useEffect(() => {
    if (camera instanceof PerspectiveCamera) setFov(camera, 45);
  }, [camera]);

  useEffect(() => {
    if (followLeg !== null && route[followLeg] && route[followLeg + 1]) {
      const a = route[followLeg]!;
      const b = route[followLeg + 1]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const backD = Math.max(35, len * 0.9);
      const target = new Vector3(...toScene(mid, ground(mid)));
      const pos = new Vector3(...toScene({ x: a.x - (dx / len) * backD, y: a.y - (dy / len) * backD }, Math.max(ground(a), 0) + backD * 0.7));
      goalRef.current = { pos, target, speed: 0.12 };
    } else {
      // Toutes les bouées dans le cadre, avec de la marge ; au moins 150 m de haut.
      const xs = buoys.map((b) => b.x);
      const ys = buoys.map((b) => b.y);
      const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      const tan = Math.tan((45 * Math.PI) / 360);
      const aspect = size.width / Math.max(1, size.height);
      const spanX = Math.max(...xs) - Math.min(...xs) + 260;
      const spanY = Math.max(...ys) - Math.min(...ys) + 60;
      const h = Math.max(150, spanY / (2 * tan), spanX / (2 * tan * aspect));
      // Décalé vers la gauche : la colonne d'outils couvre le bord gauche.
      const c = new Vector3(...toScene({ x: mid.x - 0.06 * 2 * tan * h * aspect, y: mid.y }, 0));
      goalRef.current = { pos: new Vector3(c.x, h, c.z + 0.01), target: c, speed: 0.12 };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancé par Recentrer et le segment suivi
  }, [resetKey, followLeg]);

  useFrame(() => {
    const c = controlsRef.current;
    if (!c) return;
    const goalNow = goalRef.current;
    if (goalNow) {
      camera.position.lerp(goalNow.pos, goalNow.speed);
      c.target.lerp(goalNow.target, goalNow.speed);
      if (camera.position.distanceTo(goalNow.pos) < 0.1 && c.target.distanceTo(goalNow.target) < 0.1) goalRef.current = null;
    }
    c.update();
    if (onCamera) {
      const d = new Vector3();
      camera.getWorldDirection(d);
      const heading =
        followLeg === null
          ? Math.round(((-c.getAzimuthalAngle() * 180) / Math.PI + 360) % 360)
          : d.x === 0 && d.z === 0
            ? 0
            : Math.round(((Math.atan2(d.x, -d.z) * 180) / Math.PI + 360) % 360);
      const depth = Math.round(Math.max(0, -camera.position.y));
      const key = `${heading}/${depth}`;
      if (key !== lastRef.current) {
        lastRef.current = key;
        onCamera({ heading, depth });
      }
    }
  });

  const stop = () => (goalRef.current = null);
  const common = { ref: controlsRef, makeDefault: true, enableDamping: true, dampingFactor: 0.12, onStart: stop } as const;
  return followLeg === null ? (
    // Carte : elle glisse sous le doigt, deux doigts pour zoomer, tourner et incliner (clic droit à la souris).
    <MapControls
      {...common}
      minDistance={12}
      maxDistance={900}
      maxPolarAngle={Math.PI * 0.42}
      // Glisser déplace sur le plan du fond, même carte inclinée (sinon la cible s'enfonce dans le relief).
      screenSpacePanning={false}
      touches={{ ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE }}
      mouseButtons={{ LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }}
    />
  ) : (
    <OrbitControls {...common} minDistance={12} maxDistance={900} maxPolarAngle={Math.PI * 0.47} touches={{ ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }} />
  );
}

function setFov(camera: PerspectiveCamera, fov: number) {
  camera.fov = fov;
  camera.updateProjectionMatrix();
}

/** Champ de vue de l'immersion : plus large en portrait, pour voir autant sur les côtés. */
function DiveFov() {
  const { camera, size } = useThree();
  useEffect(() => {
    if (camera instanceof PerspectiveCamera) setFov(camera, size.height > size.width ? 72 : 58);
  }, [camera, size.width, size.height]);
  return null;
}
