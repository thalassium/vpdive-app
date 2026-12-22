import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Gap } from '../../../lib/membership';
import { GROUPS, isWaiting, openGaps, type Row } from './shared';

const compte = GROUPS.find((g) => g.key === 'link')!;
const licence = GROUPS.find((g) => g.key === 'licence')!;
const link: Gap = { field: 'link', kind: 'absent', sig: '' };
const lic: Gap = { field: 'licence', kind: 'not-taken', sig: '' };
const paul = { id: 'p', name: 'MARTIN Paul', picture: '' };
const row = (over: Partial<Row>, match: Partial<Row['match']> = {}) =>
  ({ match: { status: 'missing', member: null, why: '', candidates: [], ...match }, family: [], gaps: [link, lic], ignored: [], parentOf: [], pending: false, ...over }) as unknown as Row;

test('à faire : sans compte ni compte ressemblant, on attend l’inscription ; un compte ressemblant est à relier', () => {
  const waiting = row({});
  assert.ok(isWaiting(waiting));
  assert.deepEqual(openGaps(waiting, compte), []);
  assert.deepEqual(openGaps(waiting, licence), [lic], 'sa licence reste à voir');
  for (const alike of [row({}, { candidates: [paul] }), row({ family: [paul] })]) {
    assert.ok(!isWaiting(alike));
    assert.deepEqual(openGaps(alike, compte), [link]);
  }
  assert.ok(!isWaiting(row({}, { parent: paul })), 'rattaché à un parent');
});

test('à faire : ni les écarts ignorés, ni le compte tant que les fiches se lisent ; l’identité va avec le compte', () => {
  assert.deepEqual(openGaps(row({ ignored: [lic] }), licence), []);
  assert.deepEqual(openGaps(row({ pending: true, family: [paul] }), compte), []);
  const identity: Gap = { field: 'identity', kind: 'identity', sig: '' };
  assert.deepEqual(openGaps(row({ gaps: [identity] }, { member: paul }), compte), [identity]);
});
