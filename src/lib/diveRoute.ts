/**
 * Parcours de plongée sur un relief de site : altitude sous un point, caps, distances,
 * profil de profondeur. Calcul pur, sans affichage.
 *
 * Repère : mètres du quadrillage Lambert-93, centrés sur le point du site ; x vers l'est
 * du quadrillage, y vers son nord. Le nord du quadrillage n'est pas le nord vrai (convergence
 * des méridiens, ≈ 1,7° à Marseille) ni le nord de la boussole (déclinaison, ≈ 2,8° E en 2026) :
 * les caps sont corrigés des deux.
 */

export interface Pt {
  x: number;
  y: number;
}

/** Le relief d'un site : grille carrée, ligne 0 au nord, colonne 0 à l'ouest. */
export interface Terrain {
  /** Points par côté (513). */
  size: number;
  /** Pas de la grille en mètres (1). */
  spacing: number;
  /** Altitudes en mètres (négatives sous la mer) ; NaN : fond non relevé. */
  heights: Float32Array;
  /** 1 là où le relief est approché (source grossière, au-delà de la portée du lidar), 0 là où il est mesuré. */
  approx?: Uint8Array;
  /** Nature du fond cartographiée, une valeur par point (voir HABITAT) ; absente sans carte des fonds. */
  habitat?: Uint8Array;
}

/** Nature du fond, d'après la cartographie des habitats marins (meta.json : `habitat`). */
export const HABITAT = { none: 0, sediment: 1, posidonia: 2, rock: 3, coralligenous: 4 } as const;

/** Les corrections de cap d'un site, préparées avec ses données (meta.json). */
export interface Heading {
  /** Direction du nord vrai, en degrés comptés depuis le nord du quadrillage, sens horaire. */
  trueNorthGrid: number;
  /** Déclinaison magnétique en degrés, positive vers l'est. */
  declination: number;
}

const norm360 = (deg: number) => ((deg % 360) + 360) % 360;
const half = (t: Terrain) => ((t.size - 1) * t.spacing) / 2;

/** Altitude sous un point (interpolation bilinéaire) ; null hors de la grille ou sur un fond non relevé. */
export function heightAt(t: Terrain, p: Pt): number | null {
  const col = (p.x + half(t)) / t.spacing;
  const row = (half(t) - p.y) / t.spacing;
  if (col < 0 || row < 0 || col > t.size - 1 || row > t.size - 1) return null;
  const c0 = Math.min(Math.floor(col), t.size - 2);
  const r0 = Math.min(Math.floor(row), t.size - 2);
  const fc = col - c0;
  const fr = row - r0;
  const at = (r: number, c: number) => t.heights[r * t.size + c] ?? NaN;
  const h00 = at(r0, c0);
  const h01 = at(r0, c0 + 1);
  const h10 = at(r0 + 1, c0);
  const h11 = at(r0 + 1, c0 + 1);
  // Un coin de poids nul ne compte pas : son « non relevé » (NaN) ne doit pas gâcher un point relevé.
  const w = (h: number, k: number) => (k === 0 ? 0 : h * k);
  const h = w(h00, (1 - fc) * (1 - fr)) + w(h01, fc * (1 - fr)) + w(h10, (1 - fc) * fr) + w(h11, fc * fr);
  return Number.isNaN(h) ? null : h;
}

/** Profondeur positive sous un point (0 hors de l'eau) ; null si le fond n'est pas relevé. */
export function depthAt(t: Terrain, p: Pt): number | null {
  const h = heightAt(t, p);
  return h === null ? null : Math.max(0, -h);
}

/** Distance horizontale en mètres. */
export const distance = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);

/** Cap du quadrillage de a vers b, en degrés (0 = nord du quadrillage, sens horaire). */
export const gridBearing = (a: Pt, b: Pt) => norm360((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI);

/** Cap vrai et cap compas (magnétique) de a vers b. */
export function bearings(a: Pt, b: Pt, h: Heading) {
  const trueB = norm360(gridBearing(a, b) - h.trueNorthGrid);
  return { trueBearing: trueB, compass: norm360(trueB - h.declination) };
}

export interface Leg {
  from: Pt;
  to: Pt;
  /** Mètres. */
  distance: number;
  trueBearing: number;
  /** Cap à suivre à la boussole, arrondi au degré. */
  compass: number;
  depthFrom: number | null;
  depthTo: number | null;
}

/** Les segments d'un parcours. */
export function legs(points: Pt[], t: Terrain, h: Heading): Leg[] {
  const out: Leg[] = [];
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1]!;
    const to = points[i]!;
    const b = bearings(from, to, h);
    out.push({ from, to, distance: distance(from, to), trueBearing: b.trueBearing, compass: Math.round(b.compass) % 360, depthFrom: depthAt(t, from), depthTo: depthAt(t, to) });
  }
  return out;
}

/** Profil de profondeur le long du parcours, un point tous les `step` mètres (null : fond non relevé). */
export function profile(points: Pt[], t: Terrain, step = 1): { at: number; depth: number | null }[] {
  const out: { at: number; depth: number | null }[] = [];
  let run = 0;
  points.forEach((to, i) => {
    if (i === 0) {
      out.push({ at: 0, depth: depthAt(t, to) });
      return;
    }
    const from = points[i - 1]!;
    const d = distance(from, to);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) {
      const f = k / n;
      out.push({ at: run + d * f, depth: depthAt(t, { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }) });
    }
    run += d;
  });
  return out;
}

/** Longueur totale et profondeur maximale d'un parcours. */
export function summary(points: Pt[], t: Terrain) {
  const p = profile(points, t);
  const depths = p.map((s) => s.depth).filter((d): d is number => d !== null);
  return { length: p.at(-1)?.at ?? 0, maxDepth: depths.length ? Math.max(...depths) : null, unsurveyed: p.some((s) => s.depth === null) };
}

/** Graduations du profil, au-dessus du fond le plus profond : tous les 5 m sous 25 m, sinon tous les 10 m. */
export function depthTicks(max: number): number[] {
  const step = max < 25 ? 5 : 10;
  const ticks: number[] = [];
  for (let d = step; d < max; d += step) ticks.push(d);
  return ticks;
}

/** Relief stocké (terrain.bin) : entiers 16 bits en centimètres, -32768 pour « non relevé ». */
export const NO_DATA = -32768;
export function decodeTerrain(buf: ArrayBuffer, size: number, spacing: number, approxRuns?: number[], habitatRuns?: number[]): Terrain {
  const raw = new Int16Array(buf);
  if (raw.length !== size * size) throw new Error(`Relief incomplet : ${raw.length} valeurs pour ${size * size}.`);
  const heights = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) heights[i] = raw[i] === NO_DATA ? NaN : raw[i]! / 100;
  return {
    size,
    spacing,
    heights,
    ...(approxRuns ? { approx: decodeRuns(approxRuns, raw.length) } : {}),
    ...(habitatRuns ? { habitat: decodeValueRuns(habitatRuns, raw.length) } : {}),
  };
}

/**
 * Grille de petites valeurs en paires (valeur, longueur) (meta.json : `habitat`).
 * encodeValueRuns([1, 1, 4, 0]) = [1, 2, 4, 1, 0, 1].
 */
export function encodeValueRuns(values: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; ) {
    const v = values[i]!;
    let j = i + 1;
    while (j < values.length && values[j] === v) j++;
    out.push(v, j - i);
    i = j;
  }
  return out;
}

export function decodeValueRuns(pairs: number[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let i = 0;
  for (let k = 0; k + 1 < pairs.length; k += 2) {
    const n = pairs[k + 1]!;
    if (pairs[k]) out.fill(pairs[k]!, i, Math.min(length, i + n));
    i += n;
  }
  return out;
}

/**
 * Masque 0/1 en longueurs de plages alternées, en commençant par des 0 (meta.json : `approx`).
 * encodeRuns([0, 0, 1, 1, 1, 0]) = [2, 3, 1].
 */
export function encodeRuns(mask: Uint8Array): number[] {
  const runs: number[] = [];
  let cur = 0;
  let n = 0;
  for (const v of mask) {
    if ((v ? 1 : 0) === cur) n++;
    else {
      runs.push(n);
      cur = 1 - cur;
      n = 1;
    }
  }
  runs.push(n);
  return runs;
}

export function decodeRuns(runs: number[], length: number): Uint8Array {
  const mask = new Uint8Array(length);
  let i = 0;
  runs.forEach((n, k) => {
    if (k % 2) mask.fill(1, i, Math.min(length, i + n));
    i += n;
  });
  return mask;
}
