import { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Pt, Terrain } from '../../lib/diveRoute';
import type { Telemetry } from './pilot';

/** Côtés possibles de la zone montrée autour du ROV, en mètres (boutons − / +) ; 160 au départ. */
const VIEWS = [80, 160, 320] as const;

// Mêmes couleurs de profondeur que la carte 3D (seabed() dans underwater.ts).
const RAMP: [number, [number, number, number]][] = [
  [0, [0.66, 0.88, 0.9]],
  [10, [0.36, 0.74, 0.8]],
  [20, [0.05, 0.54, 0.64]],
  [30, [0.07, 0.36, 0.58]],
  [45, [0.04, 0.2, 0.45]],
  [60, [0.01, 0.12, 0.33]],
];

function depthColor(d: number): [number, number, number] {
  for (let i = 1; i < RAMP.length; i++) {
    const [d1, c1] = RAMP[i]!;
    const [d0, c0] = RAMP[i - 1]!;
    if (d <= d1) {
      const k = Math.max(0, (d - d0) / (d1 - d0));
      return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k];
    }
  }
  return RAMP.at(-1)![1];
}

/**
 * Tout le site vu de dessus, nord en haut, un pixel par point de la grille : couleurs de profondeur,
 * relief ombré, isobathes blanches tous les 10 m (comme celles du fond en immersion).
 */
function baseImage(t: Terrain): HTMLCanvasElement {
  const BASE = t.size;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = BASE;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(BASE, BASE);
  const m = t.spacing;
  const at = (i: number, j: number) => {
    const h = t.heights[Math.min(BASE - 1, Math.max(0, j)) * BASE + Math.min(BASE - 1, Math.max(0, i))];
    return h === undefined || Number.isNaN(h) ? null : h;
  };
  for (let j = 0; j < BASE; j++) {
    for (let i = 0; i < BASE; i++) {
      const h = at(i, j);
      const o = 4 * (j * BASE + i);
      img.data[o + 3] = 255;
      if (h === null || Number.isNaN(h)) {
        img.data.set([222, 227, 233], o);
        continue;
      }
      const hx = (at(i + 1, j) ?? h) - (at(i - 1, j) ?? h);
      const hy = (at(i, j - 1) ?? h) - (at(i, j + 1) ?? h);
      const shade = Math.max(0.55, Math.min(1.2, 0.9 + (-hx * 0.6 + hy * 0.6) / (2 * m)));
      let c: [number, number, number] = h >= 0 ? [0.74, 0.7, 0.63] : depthColor(-h);
      // Fond approché (au-delà de la portée du lidar) : hachures claires.
      if (t.approx?.[j * BASE + i] && (i + j) % 6 < 3) c = [c[0] * 0.6 + 0.37, c[1] * 0.6 + 0.38, c[2] * 0.6 + 0.38];
      // Isobathe tous les 10 m, sur 2 à 3 points de large pour rester visible une fois réduite.
      const band = Math.floor(h / 10);
      const ring = [at(i + 1, j), at(i - 1, j), at(i, j + 1), at(i, j - 1), at(i + 2, j), at(i, j + 2)].some((v) => v !== null && Math.floor(v / 10) !== band);
      if (h < 0 && ring) {
        img.data.set([255, 255, 255], o);
        continue;
      }
      img.data.set([c[0] * shade * 255, c[1] * shade * 255, c[2] * shade * 255], o);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * La mini-carte : le fond autour du ROV (au centre, avec son cap), nord en haut, le parcours et les
 * bouées ; la bouée choisie reste signalée au bord quand elle est hors du cadre. La toucher ouvre la carte.
 */
export function Minimap({
  terrain,
  buoys,
  chosen,
  route,
  telemetry,
  onOpen,
}: {
  terrain: Terrain;
  buoys: Pt[];
  chosen: number;
  route: Pt[];
  telemetry: React.RefObject<Telemetry>;
  onOpen: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const base = useMemo(() => baseImage(terrain), [terrain]);
  const [zoom, setZoom] = useState(1);
  const VIEW = VIEWS[zoom]!;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvasRef.current;
      if (!c) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const S = c.clientWidth;
      if (c.width !== Math.round(S * dpr)) c.width = c.height = Math.round(S * dpr);
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = telemetry.current;
      const half = ((terrain.size - 1) * terrain.spacing) / 2;
      ctx.fillStyle = '#dee3e9';
      ctx.fillRect(0, 0, S, S);
      // La grille : colonne 0 à l'ouest (x = -half), ligne 0 au nord (y = +half).
      ctx.drawImage(base, (t.x - VIEW / 2 + half) / terrain.spacing, (half - t.y - VIEW / 2) / terrain.spacing, VIEW / terrain.spacing, VIEW / terrain.spacing, 0, 0, S, S);
      const px = (p: Pt): [number, number] => [((p.x - t.x + VIEW / 2) / VIEW) * S, ((t.y - p.y + VIEW / 2) / VIEW) * S];

      if (route.length > 1) {
        ctx.beginPath();
        route.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
        ctx.strokeStyle = '#f2b233';
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      const inside = (v: number) => Math.min(S - 6, Math.max(6, v));
      buoys.forEach((b, i) => {
        const [x0, y0] = px(b);
        const out = x0 < 0 || y0 < 0 || x0 > S || y0 > S;
        if (out && i !== chosen) return;
        ctx.beginPath();
        ctx.arc(inside(x0), inside(y0), i === chosen ? 4.5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = i === chosen ? '#f08a24' : '#ffffff';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = i === chosen ? '#ffffff' : '#f08a24';
        ctx.stroke();
      });

      ctx.save();
      ctx.translate(S / 2, S / 2);
      ctx.rotate((t.heading * Math.PI) / 180);
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(5.5, 6);
      ctx.lineTo(0, 3);
      ctx.lineTo(-5.5, 6);
      ctx.closePath();
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#012362';
      ctx.stroke();
      ctx.restore();
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [base, route, buoys, chosen, telemetry, terrain.size, terrain.spacing, VIEW]);

  return (
    <div className="relative w-[7.8rem] h-[7.8rem] sm:w-[10.8rem] sm:h-[10.8rem]">
      <button type="button" onClick={onOpen} aria-label="Ouvrir la carte" className="relative block w-full h-full overflow-hidden rounded-2xl border-2 border-white/90 shadow-card">
        <canvas ref={canvasRef} className="w-full h-full block" />
        <span aria-hidden className="absolute top-0.5 left-1/2 -translate-x-1/2 text-[0.6875rem] font-bold text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">
          N
        </span>
      </button>
      <div className="absolute bottom-1 left-1 flex rounded-full bg-surface/90 shadow-card">
        <button
          type="button"
          aria-label="Dézoomer la mini-carte"
          disabled={zoom === VIEWS.length - 1}
          onClick={() => setZoom((z) => Math.min(VIEWS.length - 1, z + 1))}
          className="grid place-items-center size-7 rounded-full text-brand disabled:opacity-35"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Zoomer la mini-carte"
          disabled={zoom === 0}
          onClick={() => setZoom((z) => Math.max(0, z - 1))}
          className="grid place-items-center size-7 rounded-full text-brand disabled:opacity-35"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
