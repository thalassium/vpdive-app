/**
 * Génère src/data/species.json, la liste de l'écran Identification :
 *
 *   npm run species:build
 *
 *  - OBIS (api.obis.org) : les espèces marines de Méditerranée française (zone 84), avec leur
 *    classification WoRMS, qui donne le grand groupe (lib/species groupOf).
 *  - iNaturalist (api.inaturalist.org) : les espèces observées sur la côte française et en Corse
 *    (observations validées avec photo), avec nom français, photo sous licence libre et crédit,
 *    puis le nom latin et français de leurs familles.
 *
 * On garde les espèces présentes des deux côtés, observées au moins MIN_OBS fois, avec une photo libre : une
 * soixantaine de requêtes, une par seconde pour rester sous la limite d’iNaturalist (60 par minute).
 */
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { groupOf, type Species, type SpeciesData } from '../src/lib/species';

const MIN_OBS = 5;
const OUT = join(resolve(import.meta.dirname, '..'), 'src', 'data', 'species.json');
const INAT = 'https://api.inaturalist.org/v1';
// Côte méditerranéenne française et Corse ; la terre comprise est écartée par le croisement avec OBIS.
const BBOX = 'swlat=41.3&swlng=3.0&nelat=43.6&nelng=9.6';
const OPEN_PHOTOS = 'https://inaturalist-open-data.s3.amazonaws.com/photos/';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get<T>(url: string): Promise<T> {
  await sleep(1100); // iNaturalist demande au plus 60 requêtes par minute
  const res = await fetch(url, { headers: { 'User-Agent': 'vpdive-app species-build' }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json() as Promise<T>;
}

type ObisTaxon = { scientificName: string; taxonRank?: string; kingdom?: string; phylum?: string; class?: string; is_terrestrial?: boolean };
async function obisSpecies(): Promise<Map<string, ObisTaxon>> {
  // Une seule page (10 000 au plus) : par pages (skip), OBIS en répète d'une page à l'autre et en saute (le mérou royal).
  const page = await get<{ total: number; results: ObisTaxon[] }>('https://api.obis.org/v3/checklist?areaid=84&size=10000');
  if (page.total >= 10_000) throw new Error(`OBIS : ${page.total} taxons, plus qu'une page ; découper par groupe (taxonid)`);
  const out = new Map<string, ObisTaxon>();
  // Les plantes du littoral (criste marine, roquette de mer) sont aussi terrestres : écartées.
  for (const t of page.results) if (t.taxonRank === 'Species' && !t.is_terrestrial) out.set(t.scientificName, t);
  return out;
}

type Photo = { url?: string; attribution?: string; license_code?: string | null };
type InatTaxon = { id: number; name: string; iconic_taxon_name?: string; preferred_common_name?: string; ancestor_ids: number[]; default_photo?: Photo };
async function inatSpecies(): Promise<{ count: number; taxon: InatTaxon }[]> {
  const out: { count: number; taxon: InatTaxon }[] = [];
  for (let page = 1; ; page++) {
    const r = await get<{ results: { count: number; taxon: InatTaxon }[] }>(
      `${INAT}/observations/species_counts?${BBOX}&quality_grade=research&photos=true&locale=fr&per_page=500&page=${page}`,
    );
    const kept = r.results.filter((x) => x.count >= MIN_OBS);
    out.push(...kept);
    // Triées du plus observé au moins observé : la première sous le seuil arrête la lecture.
    if (kept.length < r.results.length || r.results.length < 500) return out;
  }
}

async function families(ancestors: number[]): Promise<SpeciesData['families']> {
  const out: SpeciesData['families'] = {};
  for (let i = 0; i < ancestors.length; i += 200) {
    const ids = ancestors.slice(i, i + 200).join(',');
    const r = await get<{ results: { id: number; name: string; preferred_common_name?: string }[] }>(`${INAT}/taxa?id=${ids}&rank=family&locale=fr&per_page=200`);
    for (const f of r.results) out[f.id] = { name: f.name, ...(f.preferred_common_name ? { fr: f.preferred_common_name } : {}) };
  }
  return out;
}

const obis = await obisSpecies();
console.log(`OBIS : ${obis.size} espèces marines en Méditerranée française`);
const inat = await inatSpecies();
console.log(`iNaturalist : ${inat.length} espèces observées au moins ${MIN_OBS} fois sur la zone (terre comprise)`);

/** « 429699.jpg » et le crédit, si la photo est sous licence libre (seules celles-là sont dans inaturalist-open-data). */
const openPhoto = (p?: Photo) =>
  p?.url?.startsWith(OPEN_PHOTOS) && p.license_code && p.attribution ? { photo: p.url.slice(OPEN_PHOTOS.length).replace(/\/\w+\./, '.'), credit: p.attribution } : null;

const inSea = inat.flatMap(({ count, taxon }) => {
  const o = obis.get(taxon.name);
  // Quelques espèces OBIS sans classification (Halimeda tuna) : le règne vient d'iNaturalist.
  const group = o && groupOf({ ...o, kingdom: o.kingdom ?? taxon.iconic_taxon_name });
  return group ? [{ count, taxon, group }] : [];
});
// La photo choisie pour la zone n'est pas toujours libre (castagnole, oursin noir, mérou royal) :
// on prend alors la première photo libre de la galerie du taxon, 30 taxons par requête.
const closed = inSea.filter((m) => !openPhoto(m.taxon.default_photo)).map((m) => m.taxon.id);
const gallery = new Map<number, Photo[]>();
for (let i = 0; i < closed.length; i += 30) {
  const r = await get<{ results: { id: number; taxon_photos?: { photo: Photo }[] }[] }>(`${INAT}/taxa/${closed.slice(i, i + 30).join(',')}`);
  for (const t of r.results) gallery.set(t.id, (t.taxon_photos ?? []).map((p) => p.photo));
}
const marine = inSea.flatMap((m) => {
  const p = openPhoto(m.taxon.default_photo) ?? (gallery.get(m.taxon.id) ?? []).map(openPhoto).find(Boolean);
  return p ? [{ ...m, ...p }] : [];
});
console.log(`${closed.length} photos de zone non libres, cherchées dans la galerie ; ${inSea.length - marine.length} espèces sans aucune photo libre, écartées`);
const fams = await families([...new Set(marine.flatMap((m) => m.taxon.ancestor_ids))]);

const species: Species[] = marine.flatMap(({ count, taxon, group, photo, credit }) => {
  const fam = taxon.ancestor_ids.find((id) => fams[id]);
  if (!fam) return [];
  return [{ id: taxon.id, name: taxon.name, ...(taxon.preferred_common_name ? { fr: taxon.preferred_common_name } : {}), fam, group, obs: count, photo, credit }];
});
const used = new Set(species.map((s) => String(s.fam)));
const data: SpeciesData = { families: Object.fromEntries(Object.entries(fams).filter(([id]) => used.has(id))), species };
writeFileSync(OUT, JSON.stringify(data));
console.log(`${species.length} espèces, ${used.size} familles → ${OUT}`);
const byGroup: Record<string, number> = {};
for (const s of species) byGroup[s.group] = (byGroup[s.group] ?? 0) + 1;
console.log(byGroup);
