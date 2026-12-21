/**
 * Identification des espèces de Méditerranée française : la liste (src/data/species.json) est
 * générée par `npm run species:build` (scripts/species-build.ts) à partir d'OBIS (espèces marines)
 * et d'iNaturalist (noms français, familles, photos sous licence libre).
 */
import { normalizeName } from './fuzzy';

/** Côte méditerranéenne française et Corse, la zone d'iNaturalist ; la terre est écartée par le croisement avec OBIS. */
export const BBOX = 'swlat=41.3&swlng=3.0&nelat=43.6&nelng=9.6';

export const GROUPS = ['Poissons', 'Mollusques', 'Cnidaires', 'Éponges', 'Crustacés', 'Échinodermes', 'Vers', 'Ascidies', 'Algues et plantes', 'Autres'] as const;
export type Group = (typeof GROUPS)[number];

/** Une espèce : nom scientifique, nom français, famille, observations iNaturalist, photo. */
export type Species = {
  /** Identifiant iNaturalist du taxon. */
  id: number;
  name: string;
  fr?: string;
  /** Identifiant iNaturalist de la famille (SpeciesData.families). */
  fam: number;
  group: Group;
  /** Observations validées sur la zone : l'ordre de la liste, du plus vu au plus rare. */
  obs: number;
  /** Photo d'iNaturalist (inaturalist-open-data), « 429699.jpg » : voir photoUrl. */
  photo: string;
  /** Crédit tel qu'iNaturalist le donne, licence comprise : « (c) Nom, some rights reserved (CC BY) ». */
  credit: string;
};
export type SpeciesData = { families: Record<string, { name: string; fr?: string }>; species: Species[] };

/**
 * Le grand groupe d'une espèce, d'après sa classification OBIS (WoRMS). `null` : hors du
 * glossaire : oiseaux marins, qu'on ne croise pas en plongée, et lichens des rochers.
 */
export function groupOf(t: { kingdom?: string; phylum?: string; class?: string }): Group | null {
  if (t.kingdom === 'Fungi') return null;
  if (t.kingdom === 'Plantae' || t.kingdom === 'Chromista') return 'Algues et plantes';
  switch (t.phylum) {
    case 'Mollusca':
      return 'Mollusques';
    case 'Cnidaria':
    case 'Ctenophora':
      return 'Cnidaires';
    case 'Porifera':
      return 'Éponges';
    case 'Arthropoda':
      return 'Crustacés';
    case 'Echinodermata':
      return 'Échinodermes';
    case 'Annelida':
    case 'Platyhelminthes':
    case 'Nemertea':
    case 'Sipuncula':
      return 'Vers';
    case 'Chordata':
      if (t.class === 'Aves') return null;
      if (t.class === 'Ascidiacea' || t.class === 'Thaliacea' || t.class === 'Appendicularia') return 'Ascidies';
      if (t.class === 'Mammalia' || t.class === 'Reptilia') return 'Autres';
      return 'Poissons';
  }
  return 'Autres';
}

/** Adresse de la photo à la taille voulue (square 75 px, small 240 px, medium 500 px). */
export const photoUrl = (photo: string, size: 'square' | 'small' | 'medium') => {
  const [id, ext] = photo.split('.');
  return `https://inaturalist-open-data.s3.amazonaws.com/photos/${id}/${size}.${ext}`;
};

export const RARITY = { R: 'Rare', C: 'Commun', A: 'Abondant' } as const;
/** level : part des espèces moins ou autant vues, de 1/n (la moins vue) à 1 (la plus vue). */
export type Rarity = { level: number; letter: keyof typeof RARITY };

/** Rareté de chaque espèce (par id) : son rang d'observations iNaturalist, en tiers R / C / A. */
export function rarities(species: Species[]): Map<number, Rarity> {
  const sorted = [...species].sort((a, b) => a.obs - b.obs);
  const out = new Map<number, Rarity>();
  let first = 0;
  sorted.forEach((s, i) => {
    if (i && s.obs !== sorted[i - 1]!.obs) first = i; // à égalité d'observations, même rang
    const n = sorted.length;
    out.set(s.id, { level: (first + 1) / n, letter: first * 3 < n ? 'R' : first * 3 < 2 * n ? 'C' : 'A' });
  });
  return out;
}

/** Les espèces dont le nom français, le nom scientifique ou la famille contient le texte tapé. */
export function searchSpecies(typed: string, data: SpeciesData): Species[] {
  const q = normalizeName(typed);
  if (!q) return [];
  return data.species.filter((s) => {
    const f = data.families[s.fam];
    return [s.fr, s.name, f?.name, f?.fr].some((n) => n && normalizeName(n).includes(q));
  });
}
