import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PILOT_KEYS, liftStep } from './pilot';

test('flèches haut/bas et PageUp/PageDown font monter et descendre', () => {
  assert.deepEqual(PILOT_KEYS.ArrowUp, ['lift', 1]);
  assert.deepEqual(PILOT_KEYS.PageUp, ['lift', 1]);
  assert.deepEqual(PILOT_KEYS.ArrowDown, ['lift', -1]);
  assert.deepEqual(PILOT_KEYS.PageDown, ['lift', -1]);
});

test('Z/S avancent et reculent, Q/D et flèches gauche/droite pivotent', () => {
  assert.deepEqual(PILOT_KEYS.KeyW, ['fwd', 1]);
  assert.deepEqual(PILOT_KEYS.KeyS, ['fwd', -1]);
  assert.deepEqual(PILOT_KEYS.KeyA, ['turn', -1]);
  assert.deepEqual(PILOT_KEYS.ArrowLeft, ['turn', -1]);
  assert.deepEqual(PILOT_KEYS.KeyD, ['turn', 1]);
  assert.deepEqual(PILOT_KEYS.ArrowRight, ['turn', 1]);
});

test('E et A ne pilotent plus', () => {
  assert.equal(PILOT_KEYS.KeyE, undefined);
  assert.equal(PILOT_KEYS.KeyQ, undefined);
});

test('un clic dans la moitié haute de la glissière monte de 2 m, dans la moitié basse descend de 2 m', () => {
  assert.equal(liftStep(110, 100, 176), 2);
  assert.equal(liftStep(270, 100, 176), -2);
});
