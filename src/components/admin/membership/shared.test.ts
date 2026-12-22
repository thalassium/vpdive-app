import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Gap } from '../../../lib/membership';
import { GROUPS, lit, openGaps, rank, setAside, type Row } from './shared';

const group = (key: string) => GROUPS.find((g) => g.key === key)!;
const compte = group('link');
const licence = group('licence');
const absent: Gap = { field: 'link', kind: 'absent', sig: '' };
const homonym: Gap = { field: 'link', kind: 'homonym', sig: '' };
const family: Gap = { field: 'link', kind: 'family', sig: '' };
const lic: Gap = { field: 'licence', kind: 'not-taken', sig: '' };
const paul = { id: 'p', name: 'MARTIN Paul', picture: '' };
/** Par défaut : aucun compte, et une licence payée jamais créée à la FFESSM. */
const row = (over: Partial<Row>, match: Partial<Row['match']> = {}) =>
  ({ match: { status: 'missing', member: null, why: '', candidates: [], ...match }, family: [], gaps: [absent, lic], ignored: [], parentOf: [], pending: false, ...over }) as unknown as Row;

test('le compte passe d’abord dans le tableau', () => {
  assert.equal(GROUPS[0], compte);
});

test('à faire : toute personne sans compte compte, même si aucun compte ne lui ressemble ; pas une fois ignorée', () => {
  assert.deepEqual(openGaps(row({}), compte), [absent]);
  assert.deepEqual(openGaps(row({}), licence), [lic], 'sa licence aussi');
  assert.deepEqual(openGaps(row({ ignored: [absent] }), compte), []);
});

test('à faire : ni les écarts ignorés, ni le compte tant que les fiches se lisent ; l’identité va avec le compte', () => {
  assert.deepEqual(openGaps(row({ ignored: [lic] }), licence), []);
  assert.deepEqual(openGaps(row({ pending: true, gaps: [family], family: [paul] }), compte), []);
  const identity: Gap = { field: 'identity', kind: 'identity', sig: '' };
  assert.deepEqual(openGaps(row({ gaps: [identity] }, { member: paul }), compte), [identity]);
});

test('ordre des lignes : à relier ou à rattacher, puis les comptes, puis les lignes sans compte', () => {
  const rows = [
    row({ gaps: [homonym] }, { status: 'confirm', candidates: [paul] }),
    row({ gaps: [family], family: [paul] }),
    row({ gaps: [] }, { status: 'sure', member: paul }),
    row({}),
    row({ gaps: [] }, { parent: paul, why: 'rattaché à MARTIN Paul (parent), selon Léa' }),
    row({ gaps: [homonym], ignored: [homonym] }, { status: 'confirm', candidates: [paul] }),
  ];
  assert.deepEqual(rows.map(rank), [0, 0, 1, 2, 2, 2]);
});

test('ligne grisée : sans compte, seuls le compte et une contradiction HelloAsso / FFESSM se montrent', () => {
  const none = row({});
  assert.ok(lit(none, compte, 'vpdive'));
  assert.ok(!lit(none, group('adhesion'), 'helloasso'));
  assert.ok(lit(none, licence, 'helloasso') && lit(none, licence, 'ffessm'), 'licence payée jamais créée : à régler sur Mon Club, compte ou pas');
  assert.ok(!lit(none, licence, 'vpdive'));
  assert.ok(!lit(none, group('insurance'), 'ffessm'));
  assert.ok(lit(row({ gaps: [] }, { member: paul }), group('brevets'), 'vpdive'));
});

test('« pas dans VPDive » d’avant : rangé avec les ignorés ; un enfant rattaché à un parent ne l’est pas', () => {
  assert.ok(setAside(row({ gaps: [] }, { why: 'pas dans VPDive, selon Léa' })));
  assert.ok(!setAside(row({ gaps: [] }, { why: 'rattaché à MARTIN Paul (parent), selon Léa', parent: paul })));
  assert.ok(!setAside(row({})));
});
