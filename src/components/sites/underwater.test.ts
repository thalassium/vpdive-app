import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { HABITAT, type Terrain } from '../../lib/diveRoute';
import { gorgons } from './underwater';

// Pas de navigateur ici : seule la texture de l'éventail demande un canvas, un faux suffit.
const fake: unknown = new Proxy(function () {}, { get: () => fake, apply: () => fake, set: () => true });
(globalThis as { document?: unknown }).document = { createElement: () => ({ getContext: () => fake }) };

/** Relief dont le fond ne dépend que de la colonne (1 m par point), et colonnes (0 = bord ouest) des éventails posés. */
function fanColumns(size: number, height: (col: number) => number, kind: (col: number) => number): number[] {
  const t: Terrain = { size, spacing: 1, heights: new Float32Array(size * size), habitat: new Uint8Array(size * size) };
  for (let k = 0; k < size * size; k++) {
    t.heights[k] = height(k % size);
    t.habitat![k] = kind(k % size);
  }
  const mesh = gorgons(t);
  const m = new Matrix4();
  return Array.from({ length: mesh?.count ?? 0 }, (_, i) => {
    mesh!.getMatrixAt(i, m);
    return new Vector3().setFromMatrixPosition(m).x + (size - 1) / 2;
  });
}

test('le pied de paroi classé sable porte des gorgones, pas une marche isolée dans le sable', () => {
  // Replat de roche à 20 m, paroi jusqu'à 40 m (colonnes 20 à 27) dont la carte coupe le milieu, puis une marche à 22 m de la roche.
  const height = (c: number) => (c < 20 ? -20 : c < 27 ? -20 - (20 * (c - 20)) / 7 : c < 44 ? -40 : c < 48 ? -40 - 1.25 * (c - 44) : -45);
  const cols = fanColumns(61, height, (c) => (c < 24 ? HABITAT.rock : HABITAT.sediment));
  assert.ok(cols.some((c) => c > 25.2 && c < 28), 'aucun éventail au pied de la paroi');
  assert.ok(!cols.some((c) => c > 40), 'éventails sur la marche de sable');
});

test('sur le coralligène, les pentes sont plus garnies que le plat', () => {
  const flat = fanColumns(41, () => -30, () => HABITAT.coralligenous).length;
  const slope = fanColumns(41, (c) => -15 - c, () => HABITAT.coralligenous).length;
  assert.ok(flat > 0 && slope > 2 * flat, `plat ${flat}, pente ${slope}`);
});
