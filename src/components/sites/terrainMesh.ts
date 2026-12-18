import Martini from '@mapbox/martini';
import { BufferAttribute, BufferGeometry } from 'three';
import type { Terrain } from '../../lib/diveRoute';

/**
 * Le maillage du relief : grille simplifiée par Martini (erreur verticale ≤ 0,2 m, invisible à
 * l'œil, deux à dix fois moins de triangles). Repère three.js : X vers l'est, Y vers le haut,
 * -Z vers le nord du quadrillage ; 1 unité = 1 m. Attribut `surveyed` : 1 sur un fond mesuré au
 * lidar, 0 sur un fond approché (au-delà de sa portée) ou sur un trou (rempli à plat au plus profond).
 */
export function terrainGeometry(t: Terrain, maxError = 0.2): BufferGeometry {
  let deepest = Infinity;
  for (const h of t.heights) if (!Number.isNaN(h)) deepest = Math.min(deepest, h);
  const filled = new Float32Array(t.heights.length);
  for (let i = 0; i < filled.length; i++) filled[i] = Number.isNaN(t.heights[i]!) ? deepest : t.heights[i]!;

  const { vertices, triangles } = new Martini(t.size).createTile(filled).getMesh(maxError);
  const n = vertices.length / 2;
  const half = ((t.size - 1) * t.spacing) / 2;
  const position = new Float32Array(n * 3);
  const surveyed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const col = vertices[2 * i]!;
    const row = vertices[2 * i + 1]!;
    const k = row * t.size + col;
    position[3 * i] = col * t.spacing - half;
    position[3 * i + 1] = filled[k]!;
    position[3 * i + 2] = row * t.spacing - half;
    surveyed[i] = Number.isNaN(t.heights[k]!) || t.approx?.[k] ? 0 : 1;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('surveyed', new BufferAttribute(surveyed, 1));
  g.setIndex(new BufferAttribute(triangles, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Point du site (x est, y nord, en m) → position three.js à l'altitude donnée. */
export const toScene = (p: { x: number; y: number }, h: number): [number, number, number] => [p.x, h, -p.y];
