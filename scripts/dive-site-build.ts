/**
 * Prépare le relief 3D des sites de plongée (src/data/diveSites.ts) à partir de Litto3D® PACA 2015
 * (Shom/IGN, lidar à 1 m, Licence Ouverte 2.0) :
 *
 *   npm run sites:build            tous les sites
 *   npm run sites:build moyades    un site
 *
 * Pour chaque site : les paquets Litto3D (5 × 5 km) qui touchent la fenêtre sont pris dans
 * data/litto3d/<paquet>.7z (téléchargés s'ils manquent), extraits, et une fenêtre de 512 m centrée sur le site est copiée à 1 m, sans
 * rééchantillonnage, dans public/sites/<id>/terrain.bin (entiers 16 bits en cm, -32768 = non relevé)
 * avec public/sites/<id>/meta.json (repère, corrections de cap, repères, source).
 *
 * Le lidar ne voit plus le fond au-delà de 45 m environ. Là où il n'a rien, le relief vient du MNT
 * européen EMODnet Bathymetry (maille ≈ 115 m, CC BY 4.0, data/emodnet/<id>.txt), recalé sur le bord
 * du lidar pour qu'il n'y ait pas de marche au raccord. Ces zones sont marquées « approchées »
 * (meta.json : approx) : l'appli les montre comme telles.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import proj4 from 'proj4';
import geomagnetism from 'geomagnetism';
import { DIVE_SITES, LITTO3D_CREDIT, type DiveSite } from '../src/data/diveSites';
import { encodeRuns, NO_DATA } from '../src/lib/diveRoute';

const ROOT = resolve(import.meta.dirname, '..');
const CACHE = join(ROOT, 'data', 'litto3d');
const SIZE = 513; // points par côté : 512 m au pas de 1 m
const HALF = (SIZE - 1) / 2;
const PACK_URL = (pack: string) =>
  `https://services.data.shom.fr/x13f1b4faeszdyinv9zqxmx1/telechargement/prepackageGroup/LITTO3D_PACA_2015_PACK_DL/prepackage/${pack}/file/${pack}.7z`;
const PRODUCT_PAGE = 'https://diffusion.shom.fr/donnees/altimetrie-littorale/litto3d-paca-2015.html';

proj4.defs('EPSG:2154', '+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
const toL93 = (lon: number, lat: number) => proj4('EPSG:4326', 'EPSG:2154', [lon, lat]) as [number, number];
const toWgs = (x: number, y: number) => proj4('EPSG:2154', 'EPSG:4326', [x, y]) as [number, number];

const EMODNET_CACHE = join(ROOT, 'data', 'emodnet');
const EMODNET_CREDIT = 'EMODnet Bathymetry';
/** Sur combien de mètres l'écart entre lidar et EMODnet, mesuré au bord du lidar, s'efface. */
const BLEND = 60;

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
 * Comble les trous du lidar avec la grille grossière. L'écart lidar − grille, mesuré au bord du
 * lidar, est reporté sur le trou (le bord le plus proche) et s'efface sur BLEND mètres : le relief
 * part exactement du dernier point mesuré puis rejoint la grille. Renvoie le masque des points comblés.
 */
function fillGaps(grid: Int16Array, size: number, coarse: Float32Array): Uint8Array {
  const n = size * size;
  const approx = new Uint8Array(n);
  const offset = new Float32Array(n);
  const dist = new Float32Array(n).fill(Infinity);
  const queue: number[] = [];
  for (let k = 0; k < n; k++) {
    if (grid[k] !== NO_DATA) continue;
    approx[k] = 1;
  }
  // Points de départ : les points mesurés qui touchent un trou.
  for (let k = 0; k < n; k++) {
    if (approx[k]) continue;
    const r = Math.floor(k / size);
    const touches = [k - 1, k + 1, k - size, k + size].some((m, i) => m >= 0 && m < n && (i > 1 || Math.floor(m / size) === r) && approx[m]);
    if (!touches) continue;
    offset[k] = grid[k]! / 100 - coarse[k]!;
    dist[k] = 0;
    queue.push(k);
  }
  // Parcours en largeur (8 voisins, pas de 1 ou √2) : chaque point comblé hérite du bord le plus proche.
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q]!;
    const r = Math.floor(k / size);
    const c = k % size;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
        const m = rr * size + cc;
        if (!approx[m]) continue;
        const d = dist[k]! + (dr && dc ? Math.SQRT2 : 1);
        if (d >= dist[m]!) continue;
        if (dist[m] === Infinity) queue.push(m);
        dist[m] = d;
        offset[m] = offset[k]!;
      }
    }
  }
  for (let k = 0; k < n; k++) {
    if (!approx[k]) continue;
    const off = Number.isFinite(dist[k]!) ? offset[k]! * Math.exp(-dist[k]! / BLEND) : 0;
    grid[k] = Math.round((coarse[k]! + off) * 100);
  }
  return approx;
}

/**
 * Les paquets Litto3D qui touchent la fenêtre du site. Un paquet couvre 5 × 5 km et porte le nom de
 * son coin nord-ouest en km Lambert-93 : x arrondi à 5 km en dessous, y à 5 km au-dessus (0890_6235).
 */
function packsFor(sx: number, sy: number): string[] {
  const names = new Set<string>();
  for (const dx of [-HALF - 1, HALF + 1]) {
    for (const dy of [-HALF - 1, HALF + 1]) {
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
  const [sx, sy] = toL93(site.lon, site.lat);
  const packs = packsFor(sx, sy);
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
  const approx = fillGaps(grid, SIZE, coarse);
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
    credit: `${LITTO3D_CREDIT} ; ${EMODNET_CREDIT}`,
    approx: encodeRuns(approx),
    licence: 'Litto3D : Licence Ouverte Etalab 2.0 ; EMODnet Bathymetry : CC BY 4.0',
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
