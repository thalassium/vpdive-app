/**
 * Prépare le relief 3D des sites de plongée (src/data/diveSites.ts) à partir de Litto3D® PACA 2015
 * (Shom/IGN, lidar à 1 m, Licence Ouverte 2.0) :
 *
 *   npm run sites:build            tous les sites
 *   npm run sites:build moyades    un site
 *
 * Pour chaque site : les paquets Litto3D (5 × 5 km) qui touchent la fenêtre sont pris dans
 * data/litto3d/<paquet>.7z (téléchargés s'ils manquent), extraits, et une fenêtre carrée (512 m, ou extent) centrée sur le site est copiée à 1 m, sans
 * rééchantillonnage, dans public/sites/<id>/terrain.bin (entiers 16 bits en cm, -32768 = non relevé)
 * avec public/sites/<id>/meta.json (repère, corrections de cap, repères, source).
 *
 * Le lidar ne voit plus le fond au-delà de 35 à 45 m selon les sites. Là où il n'a rien, le relief
 * vient du MNT européen EMODnet Bathymetry (maille ≈ 115 m, CC BY 4.0, data/emodnet/<id>.txt),
 * calé sur le bord du lidar (pas de marche au raccord) et sur les sondes des levés du Shom posés dans
 * data/leves/ (voir readSoundings). Ces zones sont marquées « approchées » (meta.json : approx) :
 * l'appli les montre comme telles.
 *
 * La nature du fond (sable, posidonie, roche, coralligène) vient de la cartographie des habitats
 * marins du Parc national des Calanques (programme CARTHAM, diffusée par l'OFB, data/habitats/<id>.json),
 * utilisée dans le cadre de la convention entre le club, le Parc et l'OFB ; citation obligatoire.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import proj4 from 'proj4';
import geomagnetism from 'geomagnetism';
import { DIVE_SITES, LITTO3D_CREDIT, type DiveSite } from '../src/data/diveSites';
import { encodeRuns, encodeValueRuns, HABITAT, NO_DATA } from '../src/lib/diveRoute';

const ROOT = resolve(import.meta.dirname, '..');
const CACHE = join(ROOT, 'data', 'litto3d');
const PACK_URL = (pack: string) =>
  `https://services.data.shom.fr/x13f1b4faeszdyinv9zqxmx1/telechargement/prepackageGroup/LITTO3D_PACA_2015_PACK_DL/prepackage/${pack}/file/${pack}.7z`;
const PRODUCT_PAGE = 'https://diffusion.shom.fr/donnees/altimetrie-littorale/litto3d-paca-2015.html';

proj4.defs('EPSG:2154', '+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
const toL93 = (lon: number, lat: number) => proj4('EPSG:4326', 'EPSG:2154', [lon, lat]) as [number, number];
const toWgs = (x: number, y: number) => proj4('EPSG:2154', 'EPSG:4326', [x, y]) as [number, number];

const EMODNET_CACHE = join(ROOT, 'data', 'emodnet');
const LEVES = join(ROOT, 'data', 'leves');
const EMODNET_CREDIT = 'EMODnet Bathymetry';
const HABITATS = join(ROOT, 'data', 'habitats');
const HABITAT_WFS =
  'https://wxs.ofb.fr/geoserver/habitat/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=habitat:eco_med_n2000_dhff_mpnc_habitat_aamp_pol_3857&outputFormat=application/json';
const HABITAT_CREDIT = 'Habitats : Programme CARTHAM, contrat AAMP-COMEX SA/GIS Posidonie, 2012';
/** Citation exigée sur les cartes par le producteur (fiche OFB de la couche). */
const HABITAT_CITATION =
  'Programme CARTHAM, contrat AAMP-COMEX SA/GIS Posidonie, 2012 (selon les données SHOM, 2009 ; IGN, 2008 ; Bernard et al., 2003 (Conseil Général 13, GIS Posidonie & IFREMER) ; Cadiou et al., 2006 (contrat Office National des Forêts 13/84, GIS Posidonie/IFREMER/COM) ; Holon et Descamp, 2008 (Andromède Océanologie) ; Berne et al., 2001 (IFREMER) ; Le Suave et Normand, 1996 (IFREMER) ; Fourt et Goujard, 2011 (GIS Posidonie))';
const toMerc = (x: number, y: number) => proj4('EPSG:2154', 'EPSG:3857', [x, y]) as [number, number];
const mercToL93 = (x: number, y: number) => proj4('EPSG:3857', 'EPSG:2154', [x, y]) as [number, number];

interface HabitatFeature {
  properties: { lib_mnhn?: string | null; lib_ch2004?: string | null };
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] } | null;
}

/** La classe de fond d'un polygone de la cartographie (libellés MNHN et Cahiers d'habitats). */
function habitatClass(p: HabitatFeature['properties']): number {
  const lib = `${p.lib_mnhn ?? ''} ${p.lib_ch2004 ?? ''}`;
  if (/coralli/i.test(lib)) return HABITAT.coralligenous;
  if (/posidoni/i.test(lib)) return HABITAT.posidonia;
  if (/roche|algues infralittorales|algues photophiles/i.test(lib)) return HABITAT.rock;
  return HABITAT.sediment;
}

/**
 * La nature du fond sur la fenêtre, un octet par point (HABITAT), ou null hors de la carte.
 * Les polygones sont peints par classe croissante : le coralligène, en petites taches, reste visible.
 */
async function habitats(site: DiveSite, size: number, minX: number, maxY: number): Promise<Uint8Array | null> {
  mkdirSync(HABITATS, { recursive: true });
  const file = join(HABITATS, `${site.id}.json`);
  if (!existsSync(file)) {
    const [x0, y0] = toMerc(minX - 50, maxY - size - 50);
    const [x1, y1] = toMerc(minX + size + 50, maxY + 50);
    console.log('Téléchargement de la carte des fonds (OFB)…');
    const res = await fetch(`${HABITAT_WFS}&bbox=${[x0, y0, x1, y1].map(Math.round).join(',')},EPSG:3857`);
    if (!res.ok) throw new Error(`Carte des fonds : HTTP ${res.status}`);
    writeFileSync(file, await res.text());
  }
  const features = (JSON.parse(readFileSync(file, 'utf8')) as { features: HabitatFeature[] }).features;
  if (!features.length) return null;
  const grid = new Uint8Array(size * size);
  const shapes = features
    .filter((f) => f.geometry)
    .map((f) => ({ k: habitatClass(f.properties), g: f.geometry! }))
    .sort((a, b) => a.k - b.k);
  for (const { k, g } of shapes) {
    const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as number[][][][];
    for (const poly of polys) {
      // Anneaux en colonnes/lignes de la grille ; remplissage pair-impair, ligne par ligne (trous compris).
      const rings = poly.map((ring) =>
        ring.map(([x, y]) => {
          const [e, n] = mercToL93(x!, y!);
          return [e - minX, maxY - n] as const;
        }),
      );
      let top = Infinity;
      let bottom = -Infinity;
      for (const ring of rings) {
        for (const [, r] of ring) {
          top = Math.min(top, r);
          bottom = Math.max(bottom, r);
        }
      }
      for (let r = Math.max(0, Math.ceil(top)); r <= Math.min(size - 1, Math.floor(bottom)); r++) {
        const xs: number[] = [];
        for (const ring of rings) {
          for (let i = 0; i + 1 < ring.length; i++) {
            const [xa, ya] = ring[i]!;
            const [xb, yb] = ring[i + 1]!;
            if (ya <= r !== yb <= r) xs.push(xa + ((r - ya) / (yb - ya)) * (xb - xa));
          }
        }
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) {
          for (let c = Math.max(0, Math.ceil(xs[i]!)); c <= Math.min(size - 1, Math.floor(xs[i + 1]!)); c++) grid[r * size + c] = k;
        }
      }
    }
  }
  return grid;
}
/** Sur combien de mètres l'écart entre lidar et EMODnet, mesuré au bord du lidar, s'efface. */
const BLEND = 60;
/** Portée d'un point d'appui (bord du lidar ou sonde) dans le comblement. */
const REACH = 150;
/**
 * Rayon (m) sur lequel une sonde isolée s'étale : sans lui, chaque sonde ferait une bosse ou un creux
 * en cible. Le bord du lidar, dense, garde 2 m pour se raccorder sans marche.
 */
const SOUNDING_CORE = 15;
/** Sur combien de mètres vers l'intérieur du lidar on mesure la pente au bord. */
const EDGE_RUN = 6;
/** Pente prolongée au-delà du bord (tangente) : au moins 35°, au plus 70°. */
const WALL_MIN = 0.7;
const WALL_MAX = 2.75;
/** Tombants redressés : entre ces profondeurs, d'au moins CLIFF_MIN mètres de haut. */
const CLIFF_TOP = 15;
const CLIFF_BOTTOM = 50;
const CLIFF_MIN = 6;

/** La grille EMODnet (moyenne, en mètres, négative sous la mer) autour du site, échantillonnée en bilinéaire. */
async function emodnet(site: DiveSite): Promise<(lon: number, lat: number) => number> {
  mkdirSync(EMODNET_CACHE, { recursive: true });
  const file = join(EMODNET_CACHE, `${site.id}.txt`);
  if (!existsSync(file)) {
    const pad = 0.02;
    const url =
      'https://ows.emodnet-bathymetry.eu/wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=emodnet__mean' +
      `&subset=Long(${(site.lon - pad).toFixed(4)},${(site.lon + pad).toFixed(4)})&subset=Lat(${(site.lat - pad).toFixed(4)},${(site.lat + pad).toFixed(4)})&format=text/plain`;
    console.log('Téléchargement de la grille EMODnet…');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`EMODnet : HTTP ${res.status}`);
    writeFileSync(file, await res.text());
  }
  const txt = readFileSync(file, 'latin1');
  const param = (name: string) => {
    const m = txt.match(new RegExp(`PARAMETER\\["${name}", ([-0-9.eE]+)\\]`));
    if (!m) throw new Error(`EMODnet : paramètre ${name} absent de ${file}`);
    return Number(m[1]);
  };
  const dx = param('elt_0_0');
  const lon0 = param('elt_0_2');
  const dy = param('elt_1_1');
  const lat0 = param('elt_1_2');
  const range = txt.match(/GridEnvelope2D\[(\d+)\.\.(\d+), (\d+)\.\.(\d+)\]/);
  if (!range) throw new Error(`EMODnet : emprise absente de ${file}`);
  const [c0, c1, r0, r1] = range.slice(1).map(Number) as [number, number, number, number];
  const rows = txt
    .split('Band 0:')[1]!
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/).map(Number));
  const nc = c1 - c0 + 1;
  const nr = r1 - r0 + 1;
  if (rows.length !== nr || rows.some((r) => r.length !== nc)) throw new Error(`EMODnet : grille ${nc} × ${nr} attendue dans ${file}`);
  const at = (i: number, j: number) => rows[Math.min(nr - 1, Math.max(0, j))]![Math.min(nc - 1, Math.max(0, i))]!;
  // Centre de la maille (colonne c, ligne r) : lon0 + c·dx, lat0 + r·dy.
  return (lon, lat) => {
    const fi = (lon - lon0) / dx - c0;
    const fj = (lat - lat0) / dy - r0;
    const i = Math.floor(fi);
    const j = Math.floor(fj);
    const u = fi - i;
    const v = fj - j;
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
}

/**
 * Les sondes des levés bathymétriques du Shom (data/leves/*.xyz : « lon,lat,profondeur » sous le zéro
 * hydrographique), téléchargés à la main depuis diffusion.shom.fr (Levés bathymétriques, Licence
 * Ouverte). Le zéro des cartes et les anciens plombs ne tombent pas pile sur le lidar : chaque levé est
 * recalé de son écart médian avec le lidar, mesuré là où les deux se recouvrent.
 */
function readSoundings(grid: Int16Array, size: number, toCell: (lon: number, lat: number) => [number, number] | null): { list: Sounding[]; used: string[] } {
  const list: Sounding[] = [];
  const used: string[] = [];
  if (!existsSync(LEVES)) return { list, used };
  for (const name of readdirSync(LEVES).filter((f) => /\.xyz$/i.test(f)).sort()) {
    const mine: Sounding[] = [];
    const gaps: number[] = [];
    for (const line of readFileSync(join(LEVES, name), 'latin1').split(/\r?\n/)) {
      const [lon, lat, d] = line.split(',').map(Number);
      if (lon === undefined || lat === undefined || d === undefined || [lon, lat, d].some(Number.isNaN)) continue;
      const cell = toCell(lon, lat);
      if (!cell) continue;
      const [c, r] = cell;
      const v = grid[r * size + c]!;
      if (v === NO_DATA) mine.push({ c, r, h: -d });
      else gaps.push(v / 100 + d);
    }
    if (!mine.length) continue;
    gaps.sort((x, y) => x - y);
    const bias = gaps.length >= 10 ? gaps[gaps.length >> 1]! : 0;
    for (const s of mine) list.push({ ...s, h: s.h + bias });
    used.push(`${name.replace(/\.xyz$/i, '')} (${mine.length} sondes, recalage ${bias.toFixed(2)} m)`);
  }
  return { list, used };
}

/** Une sonde retenue pour le comblement : position dans la grille et altitude (m, négative sous la mer). */
interface Sounding {
  c: number;
  r: number;
  h: number;
}

/**
 * Comble les trous du lidar, en deux champs :
 *
 * - le raccord : la grille grossière corrigée de l'écart (point d'appui − grille) des points d'appui à
 *   moins de REACH mètres, pondéré par l'inverse du carré de la distance ; points d'appui : le bord du
 *   lidar (un point tous les 8 m) et les sondes des levés du Shom ; la grille pèse comme un point à
 *   BLEND mètres. Loin de toute mesure, on retrouve la grille.
 * - le fond : la même chose sans le bord du lidar (grille et sondes seules).
 *
 * Le lidar s'arrête souvent en haut d'un tombant (le fond y descend trop vite pour lui). Là où le fond
 * est nettement plus bas que le bord, le raccord en ferait une rampe douce : on prolonge plutôt la pente
 * mesurée au bord (au moins WALL_MIN) jusqu'au fond, puis on suit le fond. Ailleurs, le raccord.
 * Renvoie le masque des points comblés.
 */
function fillGaps(grid: Int16Array, size: number, coarse: Float32Array, soundings: Sounding[]): Uint8Array {
  const n = size * size;
  const approx = new Uint8Array(n);
  for (let k = 0; k < n; k++) if (grid[k] === NO_DATA) approx[k] = 1;
  const h = (k: number) => grid[k]! / 100;
  const isEdge = (k: number) => {
    if (approx[k]) return false;
    const r = Math.floor(k / size);
    const c = k % size;
    return !!((c > 0 && approx[k - 1]) || (c < size - 1 && approx[k + 1]) || (r > 0 && approx[k - size]) || (r < size - 1 && approx[k + size]));
  };

  // Pente du lidar au bord : la plus forte descente moyenne sur EDGE_RUN mètres vers l'intérieur.
  const edgeSlope = new Float32Array(n);
  const edges: number[] = [];
  for (let k = 0; k < n; k++) {
    if (!isEdge(k)) continue;
    edges.push(k);
    const r = Math.floor(k / size);
    const c = k % size;
    let best = 0;
    for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const step = Math.hypot(dr, dc);
      const rr = r + dr * EDGE_RUN;
      const cc = c + dc * EDGE_RUN;
      if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
      const kk = rr * size + cc;
      if (approx[kk]) continue;
      best = Math.max(best, (h(kk) - h(k)) / (step * EDGE_RUN));
    }
    edgeSlope[k] = best;
  }

  const ctrlEdge: { c: number; r: number; off: number; core2: number }[] = [];
  const taken = new Set<number>();
  for (const k of edges) {
    const r = Math.floor(k / size);
    const c = k % size;
    const bin = Math.floor(r / 8) * size + Math.floor(c / 8);
    if (taken.has(bin)) continue;
    taken.add(bin);
    ctrlEdge.push({ c, r, off: h(k) - coarse[k]!, core2: 4 });
  }
  const ctrlSound: typeof ctrlEdge = [];
  for (const s of soundings) {
    const k = s.r * size + s.c;
    if (approx[k]) ctrlSound.push({ c: s.c, r: s.r, off: s.h - coarse[k]!, core2: SOUNDING_CORE ** 2 });
  }
  const idw = (k: number, ctrl: typeof ctrlEdge) => {
    const r = Math.floor(k / size);
    const c = k % size;
    let sw = 1 / (BLEND * BLEND);
    let so = 0;
    for (const p of ctrl) {
      const d2 = (p.c - c) ** 2 + (p.r - r) ** 2;
      if (d2 >= REACH * REACH) continue;
      const w = (1 - Math.sqrt(d2) / REACH) ** 2 / (d2 + p.core2);
      sw += w;
      so += w * p.off;
    }
    return coarse[k]! + so / sw;
  };

  const ctrlAll = ctrlEdge.concat(ctrlSound);

  // Bord du lidar le plus proche de chaque point (propagation en deux passes, distance euclidienne).
  const src = new Int32Array(n).fill(-1);
  const dist = new Float32Array(n).fill(Infinity);
  for (const k of edges) {
    src[k] = k;
    dist[k] = 0;
  }
  const relax = (k: number, kk: number) => {
    const s = src[kk]!;
    if (s < 0) return;
    const d = Math.hypot(Math.floor(k / size) - Math.floor(s / size), (k % size) - (s % size));
    if (d < dist[k]!) {
      dist[k] = d;
      src[k] = s;
    }
  };
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const k = r * size + c;
      if (c > 0) relax(k, k - 1);
      if (r > 0) {
        relax(k, k - size);
        if (c > 0) relax(k, k - size - 1);
        if (c < size - 1) relax(k, k - size + 1);
      }
    }
  }
  for (let r = size - 1; r >= 0; r--) {
    for (let c = size - 1; c >= 0; c--) {
      const k = r * size + c;
      if (c < size - 1) relax(k, k + 1);
      if (r < size - 1) {
        relax(k, k + size);
        if (c < size - 1) relax(k, k + size + 1);
        if (c > 0) relax(k, k + size - 1);
      }
    }
  }

  for (let k = 0; k < n; k++) {
    if (!approx[k]) continue;
    const joint = idw(k, ctrlAll);
    const e = src[k]!;
    if (e < 0 || dist[k]! > REACH) {
      grid[k] = Math.round(joint * 100);
      continue;
    }
    const floor = idw(k, ctrlSound);
    const top = h(e);
    // Un tombant seulement si le fond est nettement sous le bord du lidar.
    const drop = smoothstepJs(1, 4, top - floor);
    const wall = top - Math.max(WALL_MIN, Math.min(WALL_MAX, edgeSlope[e]!)) * dist[k]!;
    const cliff = softMax(wall, floor, 1.5);
    grid[k] = Math.round((joint + (cliff - joint) * drop) * 100);
  }
  // Le bord du lidar le plus proche change d'un point à l'autre : un léger lissage efface les coutures.
  const filled = new Float32Array(n);
  for (let k = 0; k < n; k++) filled[k] = h(k);
  const soft = boxBlur(boxBlur(filled, size, 3), size, 3);
  for (let k = 0; k < n; k++) if (approx[k] && dist[k]! > 2) grid[k] = Math.round(soft[k]! * 100);
  return approx;
}

function smoothstepJs(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Maximum adouci sur k mètres : le pied du tombant s'arrondit au lieu de faire un angle vif. */
function softMax(a: number, b: number, k: number) {
  const t = Math.min(1, Math.max(0, 0.5 + (a - b) / (2 * k)));
  return b + (a - b) * t + k * t * (1 - t);
}

/**
 * Redresse les tombants. Une paroi presque verticale renvoie peu d'échos au lidar : la grille du Shom
 * (et le comblement au-delà) relient alors le haut et le pied par une rampe. Là où une pente moyenne
 * sépare un replat au-dessus et un fond plus plat en dessous (au moins CLIFF_MIN mètres d'écart, entre
 * CLIFF_TOP et CLIFF_BOTTOM de fond), la rampe devient replat, paroi (≈ 70°) à mi-hauteur, puis fond :
 * la paroi suit la courbe de niveau du milieu de la rampe. Seules les rampes du lidar sont repérées.
 * Renvoie le masque des points modifiés.
 */
function sharpenCliffs(grid: Int16Array, size: number, approx: Uint8Array): Uint8Array {
  const n = size * size;
  const h = new Float32Array(n);
  for (let k = 0; k < n; k++) h[k] = grid[k]! / 100;
  // Relief lissé sur 5 m pour la pente et sa direction (la grille de 1 m est bruitée).
  const sm = boxBlur(h, size, 2);
  const at = (a: Float32Array, r: number, c: number) => a[Math.min(size - 1, Math.max(0, Math.round(r))) * size + Math.min(size - 1, Math.max(0, Math.round(c)))]!;
  const grad = (r: number, c: number) => {
    const gx = (at(sm, r, c + 2) - at(sm, r, c - 2)) / 4;
    const gy = (at(sm, r + 2, c) - at(sm, r - 2, c)) / 4;
    return { gx, gy, s: Math.hypot(gx, gy) };
  };
  // Haut et pied estimés point par point, puis lissés sur une dizaine de mètres : la paroi reste continue.
  const topV = new Float32Array(n);
  const botV = new Float32Array(n);
  const valid = new Float32Array(n);
  for (let r = 3; r < size - 3; r++) {
    for (let c = 3; c < size - 3; c++) {
      const k = r * size + c;
      const d = -h[k]!;
      // Les rampes du lidar seulement : le relief comblé n'a pas la finesse pour placer une paroi.
      if (approx[k] || d < CLIFF_TOP || d > CLIFF_BOTTOM) continue;
      const { gx, gy, s } = grad(r, c);
      if (s < 0.3 || s > 1.6) continue;
      // Vers le haut (sens du gradient) jusqu'au replat, vers le bas jusqu'au fond plus plat.
      const ux = gx / s;
      const uy = gy / s;
      let top = NaN;
      let bottom = NaN;
      for (let t = 3; t <= 30 && Number.isNaN(top); t++) if (grad(r + uy * t, c + ux * t).s < 0.45 * s) top = at(sm, r + uy * t, c + ux * t);
      for (let t = 3; t <= 30 && Number.isNaN(bottom); t++) if (grad(r - uy * t, c - ux * t).s < 0.45 * s) bottom = at(sm, r - uy * t, c - ux * t);
      if (Number.isNaN(top) || Number.isNaN(bottom) || top - bottom < CLIFF_MIN || -bottom > CLIFF_BOTTOM + 15) continue;
      topV[k] = top;
      botV[k] = bottom;
      valid[k] = 1;
    }
  }
  const vB = boxBlur(boxBlur(valid, size, 5), size, 5);
  const tB = boxBlur(boxBlur(topV, size, 5), size, 5);
  const bB = boxBlur(boxBlur(botV, size, 5), size, 5);

  const out = new Float32Array(h);
  const changed = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    if (vB[k]! < 0.05) continue;
    const top = tB[k]! / vB[k]!;
    const bottom = bB[k]! / vB[k]!;
    const drop = top - bottom;
    const hk = h[k]!;
    if (drop < CLIFF_MIN || hk > top || hk < bottom) continue;
    // Bande de hauteur de la paroi : sa largeur au sol vaut ≈ 0,36 × la hauteur (70°).
    const s = Math.max(0.3, grad(Math.floor(k / size), k % size).s);
    const mid = (top + bottom) / 2;
    const half = Math.max(0.5, 0.18 * s * drop);
    const t = Math.min(1, Math.max(0, (hk - (mid - half)) / (2 * half)));
    const cliff = bottom + drop * t * t * (3 - 2 * t);
    const w = Math.min(1, vB[k]! * 3) * Math.min(1, (drop - CLIFF_MIN) / 4);
    out[k] = hk + (cliff - hk) * w;
    if (Math.abs(out[k]! - hk) > 0.3) changed[k] = 1;
  }
  for (let k = 0; k < n; k++) grid[k] = Math.round(out[k]! * 100);
  return changed;
}

/** Distance en mètres (chanfrein 1 / √2) au point du masque le plus proche, plafonnée à cap. */
function distanceTo(mask: Uint8Array, size: number, cap: number): Float32Array {
  const d = new Float32Array(size * size).fill(cap);
  for (let k = 0; k < d.length; k++) if (mask[k]) d[k] = 0;
  const D = Math.SQRT2;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const k = r * size + c;
      let v = d[k]!;
      if (c > 0) v = Math.min(v, d[k - 1]! + 1);
      if (r > 0) {
        v = Math.min(v, d[k - size]! + 1);
        if (c > 0) v = Math.min(v, d[k - size - 1]! + D);
        if (c < size - 1) v = Math.min(v, d[k - size + 1]! + D);
      }
      d[k] = v;
    }
  }
  for (let r = size - 1; r >= 0; r--) {
    for (let c = size - 1; c >= 0; c--) {
      const k = r * size + c;
      let v = d[k]!;
      if (c < size - 1) v = Math.min(v, d[k + 1]! + 1);
      if (r < size - 1) {
        v = Math.min(v, d[k + size]! + 1);
        if (c < size - 1) v = Math.min(v, d[k + size + 1]! + D);
        if (c > 0) v = Math.min(v, d[k + size - 1]! + D);
      }
      d[k] = v;
    }
  }
  return d;
}

/** Bande (en mètres de part et d'autre de la limite roche/sable) dont on lit le haut et le pied. */
const EDGE_NEAR = 6;
const EDGE_FAR = 30;
/** Écart minimal entre la roche et le sable voisin pour y placer une paroi. */
const EDGE_MIN = 3;

/**
 * Place les tombants sur la limite roche/sable de la carte des fonds (CARTHAM). Le relief ne dit pas
 * où une paroi tombe (le lidar la lisse, les sondes sont trop espacées), mais la carte des fonds trace
 * net le bord de la roche et du coralligène sur le sable. Là où la roche est plus haute que le sable
 * voisin d'au moins EDGE_MIN mètres, entre 12 et 60 m de fond, la tendance du relief devient : replat
 * de roche, paroi (≈ 70°) sur la limite, fond de sable. Le détail du relief (à moins de 6 m) est gardé.
 * Renvoie le masque des points concernés.
 */
function habitatEdges(grid: Int16Array, size: number, habitat: Uint8Array): Uint8Array {
  const n = size * size;
  const h = new Float32Array(n);
  for (let k = 0; k < n; k++) h[k] = grid[k]! / 100;
  // Roche et coralligène, sans les taches de moins de quelques mètres.
  const rawRock = new Float32Array(n);
  const sand = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const v = habitat[k]!;
    if (v === HABITAT.rock || v === HABITAT.coralligenous) rawRock[k] = 1;
    else if (v === HABITAT.sediment) sand[k] = 1;
  }
  const rockB = boxBlur(rawRock, size, 2);
  const rock = new Uint8Array(n);
  for (let k = 0; k < n; k++) rock[k] = rockB[k]! > 0.5 ? 1 : 0;
  const cap = EDGE_FAR + 10;
  const dRock = distanceTo(rock, size, cap);
  const dSand = distanceTo(sand, size, cap);
  // Distance signée à la limite : positive côté roche, négative côté sable.
  const sd = new Float32Array(n);
  for (let k = 0; k < n; k++) sd[k] = rock[k] ? dSand[k]! : sand[k] ? -dRock[k]! : NaN;

  // Haut (roche) et pied (sable) : moyennes locales du relief dans une bande à 6–30 m de la limite.
  const topS = new Float32Array(n);
  const topW = new Float32Array(n);
  const botS = new Float32Array(n);
  const botW = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const s = sd[k]!;
    if (s >= EDGE_NEAR && s <= EDGE_FAR) {
      topS[k] = h[k]!;
      topW[k] = 1;
    } else if (s <= -EDGE_NEAR && s >= -EDGE_FAR) {
      botS[k] = h[k]!;
      botW[k] = 1;
    }
  }
  const blur2 = (a: Float32Array) => boxBlur(boxBlur(a, size, 12), size, 12);
  const [tS, tW, bS, bW] = [blur2(topS), blur2(topW), blur2(botS), blur2(botW)];
  const trend = boxBlur(boxBlur(h, size, 3), size, 3);

  const changed = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const s = sd[k]!;
    if (Number.isNaN(s) || Math.abs(s) > EDGE_FAR + 5 || tW[k]! < 0.02 || bW[k]! < 0.02) continue;
    const top = tS[k]! / tW[k]!;
    const bottom = bS[k]! / bW[k]!;
    const drop = top - bottom;
    if (drop < EDGE_MIN || -top < 12 || -bottom > 60) continue;
    // Paroi à 70° : sa largeur au sol vaut ≈ 0,36 × sa hauteur.
    const half = Math.max(0.75, 0.18 * drop);
    const shape = bottom + drop * smoothstepJs(-half, half, s);
    const w = (1 - smoothstepJs(EDGE_FAR - 5, EDGE_FAR + 5, Math.abs(s))) * Math.min(1, (drop - EDGE_MIN) / 3) * Math.min(1, Math.min(tW[k]!, bW[k]!) * 8);
    const out = h[k]! + (shape - trend[k]!) * w;
    if (w > 0.05) changed[k] = 1;
    grid[k] = Math.round(out * 100);
  }
  return changed;
}

/** Moyenne glissante carrée de rayon r, en deux passes séparables. */
function boxBlur(a: Float32Array, size: number, r: number): Float32Array {
  const tmp = new Float32Array(a.length);
  const res = new Float32Array(a.length);
  for (let row = 0; row < size; row++) {
    for (let c = 0; c < size; c++) {
      let s = 0;
      let m = 0;
      for (let j = Math.max(0, c - r); j <= Math.min(size - 1, c + r); j++) {
        s += a[row * size + j]!;
        m++;
      }
      tmp[row * size + c] = s / m;
    }
  }
  for (let row = 0; row < size; row++) {
    for (let c = 0; c < size; c++) {
      let s = 0;
      let m = 0;
      for (let j = Math.max(0, row - r); j <= Math.min(size - 1, row + r); j++) {
        s += tmp[j * size + c]!;
        m++;
      }
      res[row * size + c] = s / m;
    }
  }
  return res;
}

/**
 * Les paquets Litto3D qui touchent la fenêtre du site. Un paquet couvre 5 × 5 km et porte le nom de
 * son coin nord-ouest en km Lambert-93 : x arrondi à 5 km en dessous, y à 5 km au-dessus (0890_6235).
 */
function packsFor(sx: number, sy: number, half: number): string[] {
  const names = new Set<string>();
  for (const dx of [-half - 1, half + 1]) {
    for (const dy of [-half - 1, half + 1]) {
      const x = Math.floor((sx + dx) / 5000) * 5;
      const y = Math.floor((sy + dy) / 5000) * 5 + 5;
      names.add(`${String(x).padStart(4, '0')}_${y}`);
    }
  }
  return [...names].sort();
}

/** Le paquet Litto3D, téléchargé s'il n'est pas déjà dans data/litto3d/ ; null s'il n'existe pas (pleine mer). */
async function packArchive(pack: string): Promise<string | null> {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${pack}.7z`);
  if (existsSync(file) && statSync(file).size > 1000) return file;
  console.log(`Téléchargement du paquet Litto3D ${pack}…`);
  const res = await fetch(PACK_URL(pack));
  if (res.status === 404) {
    console.log(`Pas de paquet ${pack} (zone non couverte).`);
    return null;
  }
  if (!res.ok) {
    throw new Error(
      `Le Shom refuse le téléchargement direct du paquet ${pack} (HTTP ${res.status}).\n` +
        `Téléchargez-le depuis ${PRODUCT_PAGE} (bouton « Télécharger », paquet ${pack}),\n` +
        `puis posez le fichier dans ${file} et relancez.`,
    );
  }
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

/** Extrait le paquet une fois (dossier data/litto3d/<paquet>/) et renvoie ses fichiers .asc. */
function extract(archive: string, pack: string): string[] {
  const dir = join(CACHE, pack);
  if (!existsSync(dir)) {
    console.log(`Extraction de ${pack}…`);
    // 7z-wasm ne voit le disque qu'à travers le dossier courant : chemins relatifs, barres obliques.
    const rel = (p: string) => relative(CACHE, p).split(sep).join('/');
    execFileSync(process.execPath, [join(ROOT, 'node_modules', '7z-wasm', 'cli.js'), 'x', rel(archive), `-o${rel(dir)}`, '-y'], { cwd: CACHE, stdio: 'inherit' });
  }
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.asc$/i.test(name)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

interface AscHeader {
  ncols: number;
  nrows: number;
  xll: number;
  yll: number;
  cellsize: number;
  nodata: number;
}

/** L'en-tête d'une dalle ASC (6 lignes « clé valeur »), sans lire ses valeurs. */
function header(file: string): AscHeader {
  const head = readFileSync(file, { encoding: 'latin1' }).slice(0, 400).split(/\r?\n/).slice(0, 6);
  const kv = Object.fromEntries(head.map((l) => l.trim().split(/\s+/)).map(([k, v]) => [k!.toLowerCase(), Number(v)]));
  const xll = kv.xllcorner ?? (kv.xllcenter !== undefined ? kv.xllcenter - kv.cellsize! / 2 : NaN);
  const yll = kv.yllcorner ?? (kv.yllcenter !== undefined ? kv.yllcenter - kv.cellsize! / 2 : NaN);
  return { ncols: kv.ncols!, nrows: kv.nrows!, xll, yll, cellsize: kv.cellsize!, nodata: kv.nodata_value ?? -99999 };
}

function values(file: string): Float64Array {
  const lines = readFileSync(file, { encoding: 'latin1' }).split(/\r?\n/).slice(6).join(' ').trim().split(/\s+/);
  return Float64Array.from(lines, Number);
}

async function build(site: DiveSite) {
  const SIZE = (site.extent ?? 512) + 1; // points par côté, au pas de 1 m
  const HALF = (SIZE - 1) / 2;
  const [sx, sy] = toL93(site.lon, site.lat);
  const packs = packsFor(sx, sy, HALF);
  const tiles: { file: string; h: AscHeader }[] = [];
  for (const pack of packs) {
    const archive = await packArchive(pack);
    if (!archive) continue;
    for (const file of extract(archive, pack)) {
      const h = header(file);
      if (h.cellsize === 1) tiles.push({ file, h });
    }
  }
  if (!tiles.length) throw new Error(`Aucune dalle à 1 m dans les paquets ${packs.join(', ')}.`);

  // Centre de la fenêtre : la maille de 1 m qui contient le point du site.
  const ref = tiles[0]!.h;
  const cx = ref.xll + Math.floor(sx - ref.xll) + 0.5;
  const cy = ref.yll + Math.floor(sy - ref.yll) + 0.5;
  const minX = cx - HALF;
  const maxY = cy + HALF;

  const grid = new Int16Array(SIZE * SIZE).fill(NO_DATA);
  let filled = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const { file, h } of tiles) {
    const x1 = h.xll + h.ncols;
    const y1 = h.yll + h.nrows;
    if (x1 <= minX || h.xll >= cx + HALF + 1 || y1 <= cy - HALF || h.yll >= maxY + 1) continue;
    const v = values(file);
    for (let r = 0; r < SIZE; r++) {
      const y = maxY - r;
      if (y < h.yll || y >= y1) continue;
      const tr = h.nrows - 1 - Math.floor(y - h.yll);
      for (let c = 0; c < SIZE; c++) {
        const x = minX + c;
        if (x < h.xll || x >= x1) continue;
        const z = v[tr * h.ncols + Math.floor(x - h.xll)];
        if (z === undefined || z === h.nodata || Number.isNaN(z)) continue;
        if (grid[r * SIZE + c] === NO_DATA) filled++;
        grid[r * SIZE + c] = Math.round(z * 100);
        min = Math.min(min, z);
        max = Math.max(max, z);
      }
    }
  }
  if (!filled) throw new Error(`Les paquets ${packs.join(', ')} ne couvrent pas ${site.name}.`);

  // Au-delà de la portée du lidar : EMODnet, recalé sur le bord du lidar.
  const sample = await emodnet(site);
  const coarse = new Float32Array(SIZE * SIZE);
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) coarse[r * SIZE + c] = sample(...toWgs(minX + c, maxY - r));
  }
  const toCell = (lon: number, lat: number): [number, number] | null => {
    const [x, y] = toL93(lon, lat);
    const c = Math.round(x - minX);
    const r = Math.round(maxY - y);
    return c < 0 || r < 0 || c >= SIZE || r >= SIZE ? null : [c, r];
  };
  const soundings = readSoundings(grid, SIZE, toCell);
  for (const u of soundings.used) console.log(`Levé ${u}`);
  const approx = fillGaps(grid, SIZE, coarse, soundings.list);
  const habitat = await habitats(site, SIZE, minX, maxY);
  // D'abord les tombants que trace la carte des fonds ; ailleurs, ceux que suggère le relief seul.
  const before = grid.slice();
  const edges = habitat ? habitatEdges(grid, SIZE, habitat) : new Uint8Array(grid.length);
  // Le relief seul ne redresse pas ce que la carte des fonds a déjà placé.
  const skip = approx.slice();
  let onEdges = 0;
  for (let k = 0; k < edges.length; k++) {
    if (edges[k]) skip[k] = 1;
    if (Math.abs(grid[k]! - before[k]!) > 30) {
      onEdges++;
      approx[k] = 1;
    }
  }
  console.log(`Tombants sur la limite roche/sable : ${onEdges} m² modifiés.`);
  const cliffs = sharpenCliffs(grid, SIZE, skip);
  let reshaped = 0;
  for (let k = 0; k < cliffs.length; k++) {
    if (cliffs[k] && !skip[k]) reshaped++;
    if (cliffs[k]) approx[k] = 1;
  }
  console.log(`Tombants redressés : ${reshaped} m² de lidar.`);
  if (habitat) {
    const counts = [0, 0, 0, 0, 0];
    for (const v of habitat) counts[v]!++;
    console.log(`Fonds : sédiment ${counts[1]} m², posidonie ${counts[2]} m², roche ${counts[3]} m², coralligène ${counts[4]} m², hors carte ${counts[0]} m².`);
  }
  for (let k = 0; k < grid.length; k++) {
    min = Math.min(min, grid[k]! / 100);
    max = Math.max(max, grid[k]! / 100);
  }

  // Nord vrai dans le quadrillage, et déclinaison magnétique (modèle WMM) à la date de préparation.
  const [nx, ny] = toL93(site.lon, site.lat + 0.01);
  const trueNorthGrid = (Math.atan2(nx - sx, ny - sy) * 180) / Math.PI;
  const now = new Date();
  const decl = geomagnetism.model(now).point([site.lat, site.lon]).decl;
  const nextYear = geomagnetism.model(new Date(now.getTime() + 365.25 * 864e5)).point([site.lat, site.lon]).decl;
  const local = (lon: number, lat: number) => {
    const [x, y] = toL93(lon, lat);
    return { x: Math.round((x - cx) * 10) / 10, y: Math.round((y - cy) * 10) / 10 };
  };

  const dir = join(ROOT, 'public', 'sites', site.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'terrain.bin'), Buffer.from(grid.buffer));
  const meta = {
    id: site.id,
    size: SIZE,
    spacing: 1,
    crs: 'EPSG:2154',
    center: { e: cx, n: cy },
    site: local(site.lon, site.lat),
    min: Math.round(min * 100) / 100,
    max: Math.round(max * 100) / 100,
    coverage: Math.round((filled / (SIZE * SIZE)) * 1000) / 10,
    heading: {
      trueNorthGrid: Math.round(trueNorthGrid * 1000) / 1000,
      declination: Math.round(decl * 100) / 100,
      declinationDate: now.toISOString().slice(0, 10),
      declinationAnnual: Math.round((nextYear - decl) * 100) / 100,
      model: 'WMM-2025',
    },
    markers: site.markers.map((m) => ({ label: m.label, kind: m.kind, ...local(m.lon, m.lat) })),
    credit: `${LITTO3D_CREDIT} ; ${soundings.used.length ? 'Shom, levés bathymétriques ; ' : ''}${EMODNET_CREDIT}${habitat ? ` · ${HABITAT_CREDIT}` : ''}`,
    ...(habitat ? { habitatCitation: HABITAT_CITATION } : {}),
    surveys: soundings.used,
    approx: encodeRuns(approx),
    ...(habitat ? { habitat: encodeValueRuns(habitat) } : {}),
    licence: `Litto3D : Licence Ouverte Etalab 2.0 ; EMODnet Bathymetry : CC BY 4.0${habitat ? ' ; habitats CARTHAM : convention club – Parc national des Calanques – OFB, usage non commercial, citation obligatoire' : ''}`,
    packs,
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(
    `${site.name} : ${meta.coverage} % relevé, de ${meta.min} m à ${meta.max} m, nord vrai ${meta.heading.trueNorthGrid}° du quadrillage, déclinaison ${meta.heading.declination}° E.`,
  );
}

const only = process.argv[2];
const sites = DIVE_SITES.filter((s) => !only || s.id === only);
if (!sites.length) throw new Error(`Site inconnu : ${only}`);
for (const site of sites) await build(site);
