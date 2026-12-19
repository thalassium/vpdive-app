import { decodeTerrain, type Heading, type Terrain } from '../../lib/diveRoute';

// Sans three.js : ce module est chargé avec l'écran ; le maillage (terrainMesh.ts) part avec la scène.

/** public/sites/<id>/meta.json, écrit par scripts/dive-site-build.ts. */
export interface SiteMeta {
  id: string;
  size: number;
  spacing: number;
  site: { x: number; y: number };
  min: number;
  max: number;
  coverage: number;
  heading: Heading & { declinationDate: string; declinationAnnual: number };
  markers: { label: string; kind: 'buoy' | 'poi'; x: number; y: number }[];
  credit: string;
  /** Zones de relief approché, en plages alternées (voir encodeRuns) ; absent si tout est mesuré. */
  approx?: number[];
  /** Nature du fond par point, en paires (valeur, longueur) (voir encodeValueRuns, HABITAT). */
  habitat?: number[];
}

export interface SiteData {
  meta: SiteMeta;
  terrain: Terrain;
}

export async function loadSite(id: string): Promise<SiteData> {
  const [m, t] = await Promise.all([fetch(`${import.meta.env.BASE_URL}sites/${id}/meta.json`), fetch(`${import.meta.env.BASE_URL}sites/${id}/terrain.bin`)]);
  if (!m.ok || !t.ok) throw new Error('Le relief de ce site n’est pas encore préparé.');
  const meta = (await m.json()) as SiteMeta;
  return { meta, terrain: decodeTerrain(await t.arrayBuffer(), meta.size, meta.spacing, meta.approx, meta.habitat) };
}

/** Les bouées du site ; sans bouée connue, le point du site tient lieu de mouillage. */
export function siteBuoys(meta: SiteMeta): { label: string; x: number; y: number }[] {
  const buoys = meta.markers.filter((m) => m.kind === 'buoy');
  return buoys.length ? buoys : [{ label: 'Mouillage', ...meta.site }];
}
