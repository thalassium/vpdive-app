import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestMatches, diffDocs, impacts, matches, stable, undocumented, usedRoutes } from './vpdiveDoc.js';

const doc = (paths: Record<string, Record<string, unknown>>) => ({ openapi: '3.0.0', paths });

test('stable : même texte quel que soit l’ordre des clés', () => {
  assert.equal(JSON.stringify(stable({ b: 1, a: { d: 2, c: [{ f: 1, e: 2 }] } })), '{"a":{"c":[{"e":2,"f":1}],"d":2},"b":1}');
});

test('diffDocs : opérations ajoutées, retirées, modifiées', () => {
  const before = doc({ '/api/a': { get: { summary: 'x' } }, '/api/b': { get: {}, post: {} } });
  const after = doc({ '/api/a': { get: { summary: 'y' } }, '/api/b': { get: {} }, '/api/c': { get: {} } });
  assert.deepEqual(diffDocs(before, after), { added: ['GET /api/c'], removed: ['POST /api/b'], changed: ['GET /api/a'] });
});

test('diffDocs : l’ordre des clés ne compte pas comme un changement', () => {
  const before = doc({ '/api/a': { get: { summary: 'x', tags: ['t'] } } });
  const after = doc({ '/api/a': { get: { tags: ['t'], summary: 'x' } } });
  assert.deepEqual(diffDocs(before, after), { added: [], removed: [], changed: [] });
});

test('usedRoutes : appels de l’appli et du serveur, valeurs variables et paramètres ôtés', () => {
  const src = [
    "const r = await request('/messaging/counters');",
    'await request(`/calendar/${eventToken}/event`, { ttl });',
    'await request(`/user?uct_token=${encodeURIComponent(uct)}`);',
    "const l = await requestList('/search/user', { method: 'POST' });",
    "vpdiveGet('/user/me', h);",
    'await call(caller, `/club/users/${token}/accept`, { member: 1 });',
    "fetch('/api/app?action=santa');", // appel à l'appli elle-même : ignoré
  ].join('\n');
  assert.deepEqual(usedRoutes(src).sort(), [
    '/api/calendar/{}/event',
    '/api/club/users/{}/accept',
    '/api/messaging/counters',
    '/api/search/user',
    '/api/user',
    '/api/user/me',
  ]);
});

test('matches : valeurs variables des deux côtés, nombre de segments exact', () => {
  assert.ok(matches('/api/calendar/{}/event', '/api/calendar/{token}/event'));
  assert.ok(matches('/api/validation_tracking/{}', '/api/validation_tracking/approve'));
  assert.ok(!matches('/api/calendar/{}/event', '/api/calendar/{token}'));
  assert.ok(!matches('/api/user/me', '/api/user/traceability'));
  assert.ok(matches('/api/messaging/conversation/discussion/{}', '/api/messaging/conversation/{view}/{token}'));
  // mot sur paramètre ET valeur sur mot : variante non documentée, pas une voisine
  assert.ok(!matches('/api/calendar/unregistered/{}', '/api/calendar/{token}/event'));
});

test('impacts : seules les routes de l’appli touchées par le changement', () => {
  const used = new Map([
    ['/api/messages_/notifications', ['src/a.ts']],
    ['/api/calendar/{}/event', ['src/b.ts']],
    ['/api/user/me', ['src/c.ts']],
    ['/api/jamais/documentee', ['src/d.ts']],
  ]);
  const before = doc({
    '/api/messages_/notifications': { get: {} },
    '/api/calendar/{token}/event': { get: { summary: 'v1' } },
    '/api/user/me': { get: {} },
  });
  const after = doc({ '/api/calendar/{token}/event': { get: { summary: 'v2' } }, '/api/user/me': { get: {} }, '/api/messaging/counters': { get: {} } });
  const hit = impacts(used, before, after, diffDocs(before, after));
  assert.deepEqual(hit, [
    { route: '/api/calendar/{}/event', files: ['src/b.ts'], status: 'modifiée', operations: ['GET /api/calendar/{token}/event'] },
    { route: '/api/messages_/notifications', files: ['src/a.ts'], status: 'retirée', operations: ['GET /api/messages_/notifications'] },
  ]);
  assert.deepEqual(undocumented(used, after), ['/api/jamais/documentee', '/api/messages_/notifications']);
});

test('bestMatches : la route de la doc la plus précise, pas une voisine à valeur variable', () => {
  const paths = ['/api/calendar/{token}/event', '/api/calendar/unregistered/{token}', '/api/validation_tracking/approve', '/api/validation_tracking/reject'];
  assert.deepEqual(bestMatches('/api/calendar/unregistered/{}', paths), ['/api/calendar/unregistered/{token}']);
  assert.deepEqual(bestMatches('/api/calendar/{}/event', paths), ['/api/calendar/{token}/event']);
  assert.deepEqual(bestMatches('/api/validation_tracking/{}', paths), ['/api/validation_tracking/approve', '/api/validation_tracking/reject']);
});

test('impacts : une route voisine modifiée ne touche pas la route de l’appli', () => {
  const used = new Map([['/api/calendar/unregistered/{}', ['src/a.ts']]]);
  const before = doc({ '/api/calendar/{token}/event': { get: { summary: 'v1' } }, '/api/calendar/unregistered/{token}': { get: {} } });
  const after = doc({ '/api/calendar/{token}/event': { get: { summary: 'v2' } }, '/api/calendar/unregistered/{token}': { get: {} } });
  assert.deepEqual(impacts(used, before, after, diffDocs(before, after)), []);
});
