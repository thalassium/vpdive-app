import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { idlePilot, liftStep, PILOT_KEYS, type PilotInput } from './pilot';

const RADIUS = 44;
const DEAD = 0.12;
const THUMB = 44;

const clamp = (v: number) => Math.max(-1, Math.min(1, v));
/** Zone morte au centre, puis réponse douce : les petits gestes donnent des petites vitesses. */
const shape = (v: number) => {
  const a = Math.abs(v);
  if (a < DEAD) return 0;
  const k = (a - DEAD) / (1 - DEAD);
  return Math.sign(v) * k * (0.45 + 0.55 * k);
};

/** Un appui sur la glissière plus court, et qui bouge moins, est un clic : un pas de 2 m. */
const HOLD_MS = 200;
const DRAG_PX = 6;

/**
 * Les commandes du ROV : un stick sous le pouce gauche (avancer, reculer, pivoter), qui se place là
 * où le pouce se pose, et une glissière sous le pouce droit pour monter et descendre, plus vite à
 * mesure qu'on la pousse. Elles se recentrent quand on lâche.
 */
export function PilotControls({ pilotRef }: { pilotRef: React.RefObject<PilotInput> }) {
  const touchRef = useRef(idlePilot());
  const keysRef = useRef(new Set<string>());
  const [stick, setStick] = useState<{ ox: number; oy: number; dx: number; dy: number } | null>(null);
  const [lift, setLift] = useState(0);
  const stickIdRef = useRef<number | null>(null);
  const liftIdRef = useRef<number | null>(null);
  const pressRef = useRef<{ y: number; top: number; height: number; held: boolean; timer: number } | null>(null);

  const sync = () => {
    const sum = idlePilot();
    for (const code of keysRef.current) {
      const k = PILOT_KEYS[code];
      if (k) sum[k[0]] += k[1];
    }
    pilotRef.current.fwd = clamp(touchRef.current.fwd + sum.fwd);
    pilotRef.current.turn = clamp(touchRef.current.turn + sum.turn);
    pilotRef.current.lift = clamp(touchRef.current.lift + sum.lift);
  };

  useEffect(() => {
    const input = pilotRef.current;
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    const down = (e: KeyboardEvent) => {
      if (!PILOT_KEYS[e.code] || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      keysRef.current.add(e.code);
      sync();
    };
    const up = (e: KeyboardEvent) => {
      if (keysRef.current.delete(e.code)) sync();
    };
    const clear = () => {
      keysRef.current.clear();
      sync();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
      // Un appui tenu en cours ne doit pas relancer la poussée après la fermeture des commandes.
      if (pressRef.current) clearTimeout(pressRef.current.timer);
      Object.assign(input, idlePilot());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync ne lit que des refs
  }, [pilotRef]);

  const moveStick = (ox: number, oy: number, x: number, y: number) => {
    let dx = (x - ox) / RADIUS;
    let dy = (y - oy) / RADIUS;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    touchRef.current.fwd = shape(-dy);
    touchRef.current.turn = shape(dx);
    sync();
    setStick({ ox, oy, dx, dy });
  };

  const endStick = (e: React.PointerEvent) => {
    if (e.pointerId !== stickIdRef.current) return;
    stickIdRef.current = null;
    touchRef.current.fwd = touchRef.current.turn = 0;
    sync();
    setStick(null);
  };

  const moveLift = (y: number) => {
    const p = pressRef.current;
    if (!p) return;
    p.held = true;
    const v = clamp(-(y - (p.top + p.height / 2)) / (p.height / 2 - THUMB / 2));
    touchRef.current.lift = shape(v);
    sync();
    setLift(v);
  };

  const endLift = (e: React.PointerEvent) => {
    if (e.pointerId !== liftIdRef.current) return;
    liftIdRef.current = null;
    const p = pressRef.current;
    pressRef.current = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (!p.held && e.type === 'pointerup') pilotRef.current.step = liftStep(p.y, p.top, p.height);
    touchRef.current.lift = 0;
    sync();
    setLift(0);
  };

  return (
    <>
      {/* Pouce gauche : toute la zone en bas à gauche reçoit le pouce, le stick se centre où il se pose. */}
      <div
        className="absolute left-0 bottom-0 w-[55%] max-w-[26rem] h-[45%] touch-none select-none"
        onPointerDown={(e) => {
          if (stickIdRef.current !== null) return;
          stickIdRef.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          const r = e.currentTarget.getBoundingClientRect();
          const half = RADIUS + 8;
          const ox = Math.min(Math.max(e.clientX - r.left, half + 4), r.width - half);
          const oy = Math.min(Math.max(e.clientY - r.top, half), r.height - half - 4);
          moveStick(ox, oy, e.clientX - r.left, e.clientY - r.top);
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== stickIdRef.current || !stick) return;
          const r = e.currentTarget.getBoundingClientRect();
          moveStick(stick.ox, stick.oy, e.clientX - r.left, e.clientY - r.top);
        }}
        onPointerUp={endStick}
        onPointerCancel={endStick}
      >
        <div
          aria-hidden
          className={`absolute rounded-full border-[1.5px] border-white/40 transition-opacity ${stick ? 'bg-black/30 opacity-100' : 'bg-black/20 opacity-70'}`}
          style={{
            width: 2 * (RADIUS + 8),
            height: 2 * (RADIUS + 8),
            left: stick ? stick.ox - RADIUS - 8 : 16,
            top: stick ? stick.oy - RADIUS - 8 : undefined,
            bottom: stick ? undefined : 16,
          }}
        >
          <div
            className="absolute left-1/2 top-1/2 w-11 h-11 -ml-[1.375rem] -mt-[1.375rem] rounded-full bg-white/80 shadow-card"
            style={stick ? { transform: `translate(${stick.dx * RADIUS}px, ${stick.dy * RADIUS}px)` } : undefined}
          />
        </div>
      </div>

      {/* Pouce droit : la glissière verticale, plus on pousse loin, plus ça va vite. */}
      <div
        role="slider"
        aria-label="Monter ou descendre"
        aria-orientation="vertical"
        aria-valuemin={-1}
        aria-valuemax={1}
        aria-valuenow={Math.round(lift * 10) / 10}
        className="absolute right-3 bottom-4 w-14 h-44 rounded-full border-[1.5px] border-white/40 bg-black/25 touch-none select-none"
        onPointerDown={(e) => {
          if (liftIdRef.current !== null) return;
          liftIdRef.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          const r = e.currentTarget.getBoundingClientRect();
          const y = e.clientY;
          // Tenu sans bouger, l'appui devient une poussée continue.
          const timer = window.setTimeout(() => moveLift(y), HOLD_MS);
          pressRef.current = { y, top: r.top, height: r.height, held: false, timer };
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          const p = pressRef.current;
          if (e.pointerId !== liftIdRef.current || !p) return;
          if (p.held || Math.abs(e.clientY - p.y) > DRAG_PX) moveLift(e.clientY);
        }}
        onPointerUp={endLift}
        onPointerCancel={endLift}
      >
        <ChevronUp aria-hidden className="absolute top-1.5 left-1/2 -translate-x-1/2 w-5 h-5 text-white/85" />
        <ChevronDown aria-hidden className="absolute bottom-1.5 left-1/2 -translate-x-1/2 w-5 h-5 text-white/85" />
        <div
          aria-hidden
          className="absolute left-1/2 top-1/2 w-11 h-11 -ml-[1.375rem] -mt-[1.375rem] rounded-full bg-white/80 shadow-card"
          style={{ transform: `translateY(${-lift * (88 - THUMB / 2)}px)` }}
        />
      </div>
    </>
  );
}
