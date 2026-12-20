import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bearings, decodeRuns, decodeTerrain, decodeValueRuns, depthAt, depthTicks, encodeRuns, encodeValueRuns, gridBearing, heightAt, legs, NO_DATA, profile, summary, type Terrain } from './diveRoute';

/** Petite grille 5 × 5 au pas de 1 m : le fond descend de 1 m par mètre vers l'est (x). */
function slope(): Terrain {
  const size = 5;
  const heights = new Float32Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) heights[r * size + c] = -10 - c;
  return { size, spacing: 1, heights };
}
const north = { trueNorthGrid: 0, declination: 0 };

test('altitude sous un point : grille, interpolation, hors grille', () => {
  const t = slope();
  assert.equal(heightAt(t, { x: 0, y: 0 }), -12);
  assert.equal(heightAt(t, { x: -2, y: 2 }), -10);
  assert.equal(heightAt(t, { x: 0.5, y: 0 }), -12.5);
  assert.equal(heightAt(t, { x: 3, y: 0 }), null);
  assert.equal(depthAt(t, { x: 2, y: -2 }), 14);
});

test('altitude sur un point relevé à côté d’un fond non relevé : le voisin qui ne compte pas est ignoré', () => {
  const t = slope();
  t.heights[2 * t.size + 3] = NaN; // à droite du centre
  t.heights[3 * t.size + 2] = NaN; // sous le centre
  assert.equal(heightAt(t, { x: 0, y: 0 }), -12);
  assert.equal(heightAt(t, { x: 0.5, y: 0 }), null, 'entre le centre et le trou : pas relevé');
});

test('un fond non relevé ne donne pas de profondeur', () => {
  const t = slope();
  t.heights[2 * 5 + 3] = NaN;
  assert.equal(depthAt(t, { x: 1, y: 0 }), null);
  assert.equal(depthAt(t, { x: 0.5, y: 0 }), null);
  assert.equal(depthAt(t, { x: -1, y: 0 }), 11);
});

test('caps du quadrillage : nord, est, sud, ouest', () => {
  const o = { x: 0, y: 0 };
  assert.equal(gridBearing(o, { x: 0, y: 10 }), 0);
  assert.equal(gridBearing(o, { x: 10, y: 0 }), 90);
  assert.equal(gridBearing(o, { x: 0, y: -10 }), 180);
  assert.equal(gridBearing(o, { x: -10, y: 0 }), 270);
});

test('cap compas corrigé de la convergence et de la déclinaison', () => {
  // Nord vrai à 1,7° à l'est du nord du quadrillage, déclinaison 2,8° E :
  // une route plein nord du quadrillage est au 358,3° vrai et au 355,5° compas.
  const b = bearings({ x: 0, y: 0 }, { x: 0, y: 100 }, { trueNorthGrid: 1.7, declination: 2.8 });
  assert.ok(Math.abs(b.trueBearing - 358.3) < 1e-9);
  assert.ok(Math.abs(b.compass - 355.5) < 1e-9);
});

test('segments : distance, cap arrondi, profondeurs aux extrémités', () => {
  const [leg] = legs([{ x: -2, y: 0 }, { x: 2, y: 0 }], slope(), north);
  assert.ok(leg);
  assert.equal(leg.distance, 4);
  assert.equal(leg.compass, 90);
  assert.equal(leg.depthFrom, 10);
  assert.equal(leg.depthTo, 14);
});

test('profil et résumé d’un parcours aller-retour', () => {
  const pts = [{ x: -2, y: 0 }, { x: 2, y: 0 }, { x: -2, y: 0 }];
  const p = profile(pts, slope());
  assert.equal(p.length, 9);
  assert.deepEqual(p.map((s) => s.depth), [10, 11, 12, 13, 14, 13, 12, 11, 10]);
  assert.deepEqual(summary(pts, slope()), { length: 8, maxDepth: 14, unsurveyed: false });
});

test('relief stocké : centimètres et « non relevé »', () => {
  const raw = new Int16Array([-1234, NO_DATA, 500, 0]);
  const t = decodeTerrain(raw.buffer, 2, 1);
  assert.ok(Math.abs(t.heights[0]! + 12.34) < 1e-4);
  assert.ok(Number.isNaN(t.heights[1]!));
  assert.equal(t.heights[2], 5);
  assert.throws(() => decodeTerrain(raw.buffer, 3, 1));
});

test('masque des zones approchées : plages alternées, aller-retour', () => {
  const mask = Uint8Array.from([0, 0, 1, 1, 1, 0, 1]);
  assert.deepEqual(encodeRuns(mask), [2, 3, 1, 1]);
  assert.deepEqual([...decodeRuns(encodeRuns(mask), mask.length)], [...mask]);
  assert.deepEqual(encodeRuns(Uint8Array.from([1, 1])), [0, 2]);
  const raw = Int16Array.from([100, -200, -300, -400]);
  assert.deepEqual([...decodeTerrain(raw.buffer, 2, 1, [3, 1]).approx!], [0, 0, 0, 1]);
});

test('carte des fonds : paires (valeur, longueur), aller-retour', () => {
  const v = Uint8Array.from([1, 1, 4, 0, 0, 2]);
  assert.deepEqual(encodeValueRuns(v), [1, 2, 4, 1, 0, 2, 2, 1]);
  assert.deepEqual([...decodeValueRuns(encodeValueRuns(v), v.length)], [...v]);
  assert.deepEqual(encodeValueRuns(new Uint8Array(0)), []);
  const raw = Int16Array.from([100, -200, -300, -400]);
  const t = decodeTerrain(raw.buffer, 2, 1, undefined, [0, 2, 4, 2]);
  assert.deepEqual([...t.habitat!], [0, 0, 4, 4]);
  assert.equal(t.approx, undefined);
});

test('graduations du profil : tous les 5 m sous 25 m de fond, sinon tous les 10 m', () => {
  assert.deepEqual(depthTicks(12), [5, 10]);
  assert.deepEqual(depthTicks(24.5), [5, 10, 15, 20]);
  assert.deepEqual(depthTicks(25), [10, 20]);
  assert.deepEqual(depthTicks(42), [10, 20, 30, 40]);
});
