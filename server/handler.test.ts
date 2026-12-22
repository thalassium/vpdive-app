import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Caller } from './auth.js';
import { memoryStore, type Store, type StoreState } from './store.js';
import { acquireLock, handleWith, parseBody, resetClientErrorQuota, roleEntries, roleOf, type Deps, type KnownMap, type RolesDoc } from './handler.js';

// ── Faux stockage en mémoire (journal des écritures, verrous comme le fileStore) ──

interface MemStore extends Store {
  /** Contenu brut : valeurs et listes. */
  data: { get(key: string): unknown };
  state: StoreState;
  /** Clés écrites (set et listPush), dans l'ordre. */
  writes: string[];
  locks: Map<string, number>;
}

function memStore(initial: Record<string, unknown> = {}, over: Partial<Store> = {}): MemStore {
  const base = memoryStore(initial);
  const locks = new Map<string, number>();
  const writes: string[] = [];
  return {
    ...base,
    data: { get: (key) => base.state.values[key] ?? base.state.lists[key] },
    writes,
    locks,
    set: async (key, value, options) => {
      writes.push(key);
      await base.set(key, value, options);
    },
    listPush: async (key, value, options) => {
      writes.push(key);
      await base.listPush(key, value, options);
    },
    lock: async (key, ttlMs) => {
      const until = locks.get(key);
      if (until !== undefined && until > Date.now()) return false;
      locks.set(key, Date.now() + ttlMs);
      return true;
    },
    unlock: async (key) => {
      locks.delete(key);
    },
    ...over,
  };
}

const uct = (tag: string) => `${tag}-`.padEnd(24, 'x');
const SUPER = uct('super');
const OLD = uct('old-vpdive-admin');
const OTHER = uct('other');
const LOCKED = uct('locked');
const PLAIN = uct('plain');

const caller = (over: Partial<Caller> = {}): Caller => ({
  id: 1,
  uct: SUPER,
  email: 'super@club.fr',
  name: 'Sue Per',
  clubId: '12',
  vpdiveAdmin: false,
  headers: {},
  ...over,
});

const deps = (store: Store, who: Caller = caller(), dp = false): Deps => ({
  identify: async () => who,
  isDpOf: async () => dp,
  store: () => store,
});

const req = (method: 'GET' | 'POST', query: string, body?: string) =>
  new Request(`http://localhost/api/app?${query}`, {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: method === 'POST' ? body : undefined,
  });

const known = (map: Record<string, { email?: string; vpdiveAdmin?: boolean }>): KnownMap =>
  Object.fromEntries(Object.entries(map).map(([u, k]) => [u, { email: k.email ?? `${u}@x.fr`, name: u, vpdiveAdmin: k.vpdiveAdmin ?? false, lastSeen: new Date().toISOString() }]));

const rolesDoc = (over: Partial<RolesDoc> = {}): RolesDoc => ({ version: 2, superAdmins: [], admins: [], revoked: [], ...over });

const withEnv = async (emails: string | undefined, run: () => Promise<void> | void) => {
  const before = process.env.SUPER_ADMIN_EMAILS;
  if (emails === undefined) delete process.env.SUPER_ADMIN_EMAILS;
  else process.env.SUPER_ADMIN_EMAILS = emails;
  try {
    await run();
  } finally {
    if (before === undefined) delete process.env.SUPER_ADMIN_EMAILS;
    else process.env.SUPER_ADMIN_EMAILS = before;
  }
};

// ── Résolution des rôles ──

test('roleOf : nommés, admins VPDive, révoqués, super-admins verrouillés par e-mail', async () => {
  await withEnv('Boss@Club.fr', () => {
    const roles = rolesDoc({ superAdmins: [SUPER], admins: [OTHER], revoked: [uct('revoked')] });
    const k = known({ [OLD]: { vpdiveAdmin: true }, [uct('revoked')]: { vpdiveAdmin: true }, [LOCKED]: { email: 'boss@club.fr' }, [PLAIN]: {} });
    assert.equal(roleOf(SUPER, roles, k), 'superadmin');
    assert.equal(roleOf(LOCKED, roles, k), 'superadmin', 'e-mail dans SUPER_ADMIN_EMAILS');
    assert.equal(roleOf(OTHER, roles, k), 'admin', 'nommé admin');
    assert.equal(roleOf(OLD, roles, k), 'admin', 'admin VPDive non révoqué');
    assert.equal(roleOf(uct('revoked'), roles, k), 'member', 'admin VPDive révoqué');
    assert.equal(roleOf(PLAIN, roles, k), 'member');
    assert.equal(roleOf(uct('unknown'), roles, k), 'member');

    const entries = roleEntries(roles, k);
    const by = Object.fromEntries(entries.map((e) => [e.uct, e]));
    assert.deepEqual(Object.keys(by).sort(), [SUPER, OTHER, uct('revoked'), OLD, LOCKED].sort(), 'le simple membre connu est absent');
    assert.deepEqual(by[LOCKED], { uct: LOCKED, role: 'superadmin', vpdiveAdmin: false, lockedSuperAdmin: true, revoked: false });
    assert.deepEqual(by[uct('revoked')], { uct: uct('revoked'), role: 'member', vpdiveAdmin: true, lockedSuperAdmin: false, revoked: true });
    assert.deepEqual(by[OLD], { uct: OLD, role: 'admin', vpdiveAdmin: true, lockedSuperAdmin: false, revoked: false });
  });
});

test('roleOf : sans SUPER_ADMIN_EMAILS, personne n’est verrouillé', async () => {
  await withEnv(undefined, () => {
    const k = known({ [LOCKED]: { email: 'boss@club.fr' } });
    assert.equal(roleOf(LOCKED, rolesDoc(), k), 'member');
    assert.deepEqual(roleEntries(rolesDoc(), k), []);
  });
});

test('action=me : seule la clé des membres connus est écrite', async () => {
  const store = memStore();
  const res = await handleWith(req('GET', 'action=me'), deps(store, caller({ vpdiveAdmin: true })));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { id: 1, uct: SUPER, email: 'super@club.fr', name: 'Sue Per', vpdiveAdmin: true, role: 'admin' });
  assert.ok(store.writes.includes('club:12:known'));
  assert.ok(!store.writes.includes('club:12:roles'));
});

// ── Hygiène des erreurs ──

test('parseBody : vide ou non-objet → null, JSON cassé → 400', () => {
  assert.equal(parseBody(''), null);
  assert.equal(parseBody('  '), null);
  assert.equal(parseBody('null'), null);
  assert.equal(parseBody('[1]'), null);
  assert.deepEqual(parseBody('{"a":1}'), { a: 1 });
  assert.throws(() => parseBody('{oops'), (e: unknown) => (e as { status: number; message: string }).status === 400 && (e as Error).message === 'Contenu illisible.');
});

test('corps JSON illisible → 400 « Contenu illisible. » ; corps null → 400 « Contenu manquant. »', async () => {
  const store = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }) });
  const d = deps(store);
  const role = await handleWith(req('POST', 'action=role', '{bad'), d);
  assert.equal(role.status, 400);
  assert.deepEqual(await role.json(), { error: 'Contenu illisible.' });

  const outing = await handleWith(req('POST', `action=outing&event=${uct('ev')}`, '{bad'), d);
  assert.equal(outing.status, 400);
  assert.deepEqual(await outing.json(), { error: 'Contenu illisible.' });

  const nul = await handleWith(req('POST', `action=outing&event=${uct('ev')}`, 'null'), d);
  assert.equal(nul.status, 400);
  assert.deepEqual(await nul.json(), { error: 'Contenu manquant.' });
});

/** Lignes JSON écrites par log() pendant `run`. */
async function captureLogs(run: () => Promise<void>): Promise<Record<string, unknown>[]> {
  const lines: Record<string, unknown>[] = [];
  const saved = { error: console.error, warn: console.warn, log: console.log };
  const grab = (...args: unknown[]) => {
    try {
      lines.push(JSON.parse(String(args[0])));
    } catch {
      // pas une ligne JSON
    }
  };
  console.error = grab;
  console.warn = grab;
  console.log = grab;
  try {
    await run();
  } finally {
    Object.assign(console, saved);
  }
  return lines;
}

test('erreur inattendue → 500 générique, détail dans une ligne JSON des journaux', async () => {
  const store = memStore({}, { get: async () => { throw new Error('secret interne'); } });
  const lines = await captureLogs(async () => {
    const res = await handleWith(req('GET', 'action=me'), deps(store));
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Erreur serveur.' });
  });
  const line = lines.find((l) => l.message === 'secret interne');
  assert.ok(line, 'erreur journalisée');
  assert.equal(line.level, 'error');
  assert.equal(line.action, 'me');
  assert.equal(line.status, 500);
  assert.match(String(line.at), /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(!JSON.stringify(lines).includes('super@club.fr'), 'pas d’e-mail dans les journaux');
});

// ── Déconnexion ──

test('POST action=logout → { ok: true } sans toucher au stockage', async () => {
  const store = memStore();
  const res = await handleWith(req('POST', 'action=logout'), deps(store));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(store.writes, []);
});

// ── Sortie : enregistrement sous verrou ──

const EV = uct('event');
const outingPost = (doc: unknown, baseRev: number) => req('POST', `action=outing&event=${EV}`, JSON.stringify({ doc, baseRev }));

test('outing : enregistrement puis conflit de révision, verrou relâché à chaque fois', async () => {
  const store = memStore();
  const d = deps(store, caller({ vpdiveAdmin: true }));
  const first = await handleWith(outingPost({ dives: [] }, 0), d);
  assert.equal(first.status, 200);
  const saved = ((await first.json()) as { doc: { rev: number; updatedBy: string } }).doc;
  assert.equal(saved.rev, 1);
  assert.equal(saved.updatedBy, 'Sue Per');
  assert.equal(store.locks.size, 0, 'verrou relâché');

  const stale = await handleWith(outingPost({ dives: [1] }, 0), d);
  assert.equal(stale.status, 409);
  const body = (await stale.json()) as { error: string; doc: { rev: number } };
  assert.equal(body.doc.rev, 1, 'le doc courant accompagne le conflit');
  assert.match(body.error, /modifié cette sortie/);
  assert.equal(store.locks.size, 0, 'verrou relâché après conflit');
  assert.equal((store.data.get(`club:12:outing:${EV}`) as { rev: number }).rev, 1, 'rien d’écrasé');

  const next = await handleWith(outingPost({ dives: [1] }, 1), d);
  assert.equal(next.status, 200);
  assert.equal(((await next.json()) as { doc: { rev: number } }).doc.rev, 2);
});

test('outing : les fiches de suivi sont mises à jour une fois le verrou de la sortie rendu', async () => {
  const outingLock = `club:12:outing:${EV}:lock`;
  const heldDuring: string[] = [];
  const store: MemStore = memStore({}, {
    lock: async (key, ttlMs) => {
      if (key !== outingLock && store.locks.has(outingLock)) heldDuring.push(key);
      if ((store.locks.get(key) ?? 0) > Date.now()) return false;
      store.locks.set(key, Date.now() + ttlMs);
      return true;
    },
  });
  const anna = { id: '21', name: 'ELEVE Anna', labels: [], training: 2 };
  const teacher = { id: '7', name: 'MONITEUR Lucas', labels: [], training: 0, teach: 3 };
  const doc = {
    header: { date: '2026-10-10', creneau: 'Matin' },
    dives: [{ id: 'd1', label: 'Plongée 1', validated: { by: 'DP', at: '2026-10-10T08:00:00Z' }, sheets: {}, plan: { palanquees: [{ id: 'p1', kind: 'teaching', guide: teacher, extras: [], members: [anna] }], unassigned: [] } }],
  };
  assert.equal((await handleWith(outingPost(doc, 0), deps(store, caller({ vpdiveAdmin: true })))).status, 200);
  assert.ok(store.writes.some((k) => k.includes(':fiche')), 'fiche d’Anna écrite');
  assert.deepEqual(heldDuring, [], 'aucun verrou de fiche pris sous celui de la sortie');
});

test('outing : verrou court tenu par un autre enregistrement → 503 « réessayez », pas un conflit', async () => {
  const store = memStore({ [`club:12:outing:${EV}`]: { rev: 3 } }, { lock: async () => false });
  const d = deps(store, caller({ vpdiveAdmin: true }));
  const started = Date.now();
  const res = await handleWith(outingPost({ dives: [] }, 3), d);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('Retry-After'), '1');
  const body = (await res.json()) as { retry: boolean; doc?: unknown };
  assert.equal(body.retry, true);
  assert.equal(body.doc, undefined, 'pas de « charger sa version » : rien n’a changé');
  assert.ok(Date.now() - started >= 1400, 'a réessayé pendant ~1,5 s');
  assert.ok(!store.writes.includes(`club:12:outing:${EV}`));
});

test('acquireLock : succès immédiat, refus après le délai, retente quand le verrou se libère', async () => {
  const busy = memStore({}, { lock: async () => false });
  assert.equal(await acquireLock(busy, 'k', 0), false);

  const free = memStore();
  assert.equal(await acquireLock(free, 'k'), true);
  assert.equal(await acquireLock(free, 'k', 0), false, 'déjà pris');
  setTimeout(() => void free.unlock('k'), 30);
  assert.equal(await acquireLock(free, 'k', 300, 10), true, 'repris dès que libéré');
});

test('outing : un simple membre qui n’est pas DP est refusé', async () => {
  const store = memStore();
  const res = await handleWith(req('GET', `action=outing&event=${EV}`), deps(store, caller({ uct: PLAIN })));
  assert.equal(res.status, 403);
  const dp = await handleWith(req('GET', `action=outing&event=${EV}`), deps(store, caller({ uct: PLAIN }), true));
  assert.equal(dp.status, 200);
  assert.deepEqual(await dp.json(), { doc: null, lock: null });
});

// ── Sortie : bail d'édition ──

const CLIENT_A = 'client-aaaa';
const CLIENT_B = 'client-bbbb';
const lockPost = (body: object) => req('POST', `action=outing_lock&event=${EV}`, JSON.stringify(body));
const savePost = (doc: unknown, baseRev: number, client: string) => req('POST', `action=outing&event=${EV}`, JSON.stringify({ doc, baseRev, client }));
type LockBody = { lock: { name: string; mine: boolean; since: string; expiresAt: string } | null; rev?: number; error?: string };

test('bail d’édition : A prend la main ; B lit en voyant A, ne peut ni la prendre ni enregistrer ; A rend la main, B la prend', async () => {
  const store = memStore();
  const alice = deps(store, caller({ uct: SUPER, name: 'Alice', vpdiveAdmin: true }));
  const bruno = deps(store, caller({ uct: OTHER, name: 'Bruno', vpdiveAdmin: true }));

  const got = await handleWith(lockPost({ op: 'acquire', client: CLIENT_A }), alice);
  assert.equal(got.status, 200);
  const mine = (await got.json()) as LockBody;
  assert.equal(mine.lock?.mine, true);
  assert.equal(mine.lock?.name, 'Alice');
  assert.equal(mine.rev, 0);
  assert.ok(Date.parse(mine.lock!.expiresAt) - Date.now() > 100_000, 'environ 2 minutes');

  const seen = (await (await handleWith(req('GET', `action=outing&event=${EV}&client=${CLIENT_B}`), bruno)).json()) as LockBody & { doc: unknown };
  assert.equal(seen.lock?.name, 'Alice');
  assert.equal(seen.lock?.mine, false);
  assert.equal((seen.lock as Record<string, unknown>).client, undefined, 'l’identifiant d’onglet ne sort pas');

  const refused = await handleWith(lockPost({ op: 'acquire', client: CLIENT_B }), bruno);
  assert.equal(refused.status, 423);
  assert.equal(((await refused.json()) as LockBody).lock?.name, 'Alice');
  assert.equal((await handleWith(lockPost({ op: 'acquire', client: CLIENT_B, force: true }), bruno)).status, 423, 'force : seulement pour le même membre');
  const write = await handleWith(savePost({ dives: [] }, 0, CLIENT_B), bruno);
  assert.equal(write.status, 423);
  assert.match(((await write.json()) as LockBody).error!, /Alice modifie cette fiche/);
  assert.equal((await handleWith(savePost({ dives: [] }, 0, ''), bruno)).status, 423, 'sans client (ancienne version) : refusé aussi');

  const saved = await handleWith(savePost({ dives: [] }, 0, CLIENT_A), alice);
  assert.equal(saved.status, 200);

  // Renouvelé : « depuis » ne bouge pas.
  const renewed = (await (await handleWith(lockPost({ op: 'renew', client: CLIENT_A }), alice)).json()) as LockBody;
  assert.equal(renewed.lock?.since, mine.lock?.since);
  assert.equal(renewed.rev, 1);

  assert.equal((await handleWith(lockPost({ op: 'release', client: CLIENT_B }), bruno)).status, 200, 'B ne peut pas rendre la main d’A');
  assert.equal(((await (await handleWith(req('GET', `action=outing_lock&event=${EV}`), bruno)).json()) as LockBody).lock?.name, 'Alice');
  const released = (await (await handleWith(lockPost({ op: 'release', client: CLIENT_A }), alice)).json()) as LockBody;
  assert.equal(released.lock, null);
  assert.equal(store.locks.size, 0, 'verrou court relâché');
  const taken = (await (await handleWith(lockPost({ op: 'acquire', client: CLIENT_B }), bruno)).json()) as LockBody;
  assert.equal(taken.lock?.mine, true);
  assert.equal(taken.rev, 1, 'B voit qu’une version a été enregistrée');
});

test('bail d’édition : expiré, la main est libre ; le même membre peut la reprendre depuis un autre appareil ; client exigé', async () => {
  const past = new Date(Date.now() - 1000).toISOString();
  const store = memStore({ [`club:12:outing:${EV}:lease`]: { uct: OTHER, name: 'Bruno', client: CLIENT_B, since: past, expiresAt: past } });
  const alice = deps(store, caller({ uct: SUPER, name: 'Alice', vpdiveAdmin: true }));
  assert.equal(((await (await handleWith(req('GET', `action=outing_lock&event=${EV}`), alice)).json()) as LockBody).lock, null, 'expiré : personne');
  assert.equal((await handleWith(savePost({ dives: [] }, 0, CLIENT_A), alice)).status, 200, 'bail expiré : l’écriture passe');
  assert.equal((await handleWith(lockPost({ op: 'acquire', client: CLIENT_A }), alice)).status, 200);
  const phone = await handleWith(lockPost({ op: 'acquire', client: 'client-phone' }), alice);
  assert.equal(phone.status, 423, 'autre onglet du même membre : il faut forcer');
  const forced = (await (await handleWith(lockPost({ op: 'acquire', client: 'client-phone', force: true }), alice)).json()) as LockBody;
  assert.equal(forced.lock?.mine, true);
  assert.equal((await handleWith(lockPost({ op: 'renew', client: CLIENT_A }), alice)).status, 423, 'l’ancien onglet a perdu la main');
  assert.equal((await handleWith(lockPost({ op: 'acquire' }), alice)).status, 400);
  assert.equal((await handleWith(lockPost({ op: 'voler', client: CLIENT_A }), alice)).status, 400);
});

test('marques posées par le serveur : validation, désinscription, commentaire d’encadrant', async () => {
  const store = memStore();
  const alice = deps(store, caller({ uct: SUPER, name: 'Alice', vpdiveAdmin: true }));
  const bruno = deps(store, caller({ uct: OTHER, name: 'Bruno', vpdiveAdmin: true }));
  const forged = { by: 'Quelqu’un d’autre', at: '2000-01-01T00:00:00Z' };
  const doc = (validated: unknown, note: string) => ({
    dives: [{ id: 'd1', validated, notes: note ? { p1: { text: note, ...forged } } : {} }],
    unregistered: [{ id: 'u1', name: 'X', instructor: false, ...forged }],
  });
  type Saved = { doc: { dives: { validated: { by: string; at: string } | null; notes: Record<string, { text: string; by: string; at: string }> }[]; unregistered: { by: string; at: string }[] } };
  const first = ((await (await handleWith(savePost(doc(forged, 'stagiaire'), 0, CLIENT_A), alice)).json()) as Saved).doc;
  assert.equal(first.dives[0]!.validated!.by, 'Alice', 'le nom vient du serveur');
  assert.notEqual(first.dives[0]!.validated!.at, forged.at);
  assert.equal(first.unregistered[0]!.by, 'Alice');
  assert.equal(first.dives[0]!.notes.p1!.by, 'Alice');

  // Bruno réenregistre sans rien changer à ces champs : les marques d'Alice restent.
  const second = ((await (await handleWith(savePost(doc({ by: 'Bruno', at: 'maintenant' }, 'stagiaire'), 1, CLIENT_B), bruno)).json()) as Saved).doc;
  assert.deepEqual(second.dives[0]!.validated, first.dives[0]!.validated);
  assert.deepEqual(second.unregistered[0], first.unregistered[0]);
  assert.deepEqual(second.dives[0]!.notes.p1, first.dives[0]!.notes.p1);

  // Commentaire modifié et palanquées dévalidées puis revalidées : nouvelles marques.
  const reopened = ((await (await handleWith(savePost(doc(null, 'stagiaire MF1'), 2, CLIENT_B), bruno)).json()) as Saved).doc;
  assert.equal(reopened.dives[0]!.validated, null);
  assert.equal(reopened.dives[0]!.notes.p1!.by, 'Bruno');
  const again = ((await (await handleWith(savePost(doc(forged, 'stagiaire MF1'), 3, CLIENT_B), bruno)).json()) as Saved).doc;
  assert.equal(again.dives[0]!.validated!.by, 'Bruno');
});

test('DP d’une sortie : vérifié une fois auprès de VPDive puis gardé ; outing_roles donne le nom des membres ajoutés', async () => {
  const store = memStore({
    [`club:12:outing:${EV}`]: { rev: 1, roles: { dp: ['uct:U1'] }, members: [{ id: 'uct:U1', uct: 'U1', name: 'GINS Niels', picture: '' }, { id: 'uct:U2', uct: 'U2', name: 'SANS Rôle', picture: '' }] },
  });
  let calls = 0;
  const member = caller({ uct: PLAIN, email: 'plain@club.fr' });
  const d: Deps = { identify: async () => member, isDpOf: async () => (calls++, true), store: () => store };
  for (let i = 0; i < 3; i++) assert.equal((await handleWith(req('GET', `action=outing_lock&event=${EV}`), d)).status, 200);
  assert.equal(calls, 1);
  const roles = (await (await handleWith(req('GET', `action=outing_roles&events=${EV}`), deps(store, caller({ vpdiveAdmin: true })))).json()) as { roles: Record<string, unknown>; members: Record<string, unknown> };
  assert.deepEqual(roles.members[EV], [{ id: 'uct:U1', name: 'GINS Niels' }]);
});


// ── Gestion des adhésions ──

test('adhésions : réservé aux admins ; rapprochements mémorisés et validés ; export FFESSM partagé', async () => {
  const store = memStore();
  const member = caller({ uct: PLAIN, email: 'plain@club.fr' });
  for (const q of ['action=helloasso&season=2027', 'action=ffessm', 'action=member_links']) {
    assert.equal((await handleWith(req('GET', q), deps(store, member))).status, 403, q);
  }
  const admin = caller({ vpdiveAdmin: true });
  const set = await handleWith(req('POST', 'action=member_links', JSON.stringify({ key: 'lic:A-16-733717', uct: OTHER })), deps(store, admin));
  assert.equal(set.status, 200);
  assert.equal(((await set.json()) as { links: Record<string, { uct: string }> }).links['lic:A-16-733717']?.uct, OTHER);
  assert.equal((await handleWith(req('POST', 'action=member_links', JSON.stringify({ key: 'nimporte', uct: OTHER })), deps(store, admin))).status, 400);
  assert.equal((await handleWith(req('POST', 'action=member_links', JSON.stringify({ key: 'lic:x', uct: 'pas un uct' })), deps(store, admin))).status, 400);
  const none = await handleWith(req('POST', 'action=member_links', JSON.stringify({ key: 'lic:A-16-733717', uct: null })), deps(store, admin));
  assert.deepEqual(((await none.json()) as { links: object }).links, {});
  const saved = await handleWith(req('POST', 'action=ffessm', JSON.stringify({ rows: [{ licence: 'A-16-733717' }], period: 'Du 08/10/2025 au 08/10/2026' })), deps(store, admin));
  assert.equal(saved.status, 200);
  const read = (await (await handleWith(req('GET', 'action=ffessm'), deps(store, admin))).json()) as { import: { rows: unknown[]; by: string } };
  assert.equal(read.import.rows.length, 1);
  assert.equal(read.import.by, 'Sue Per');
});

test('demandes d’inscription : réservé aux admins ; décision inconnue refusée avant tout appel à VPDive', async () => {
  const store = memStore();
  const member = caller({ uct: PLAIN, email: 'plain@club.fr' });
  assert.equal((await handleWith(req('GET', 'action=registration_requests'), deps(store, member))).status, 403);
  const admin = caller({ vpdiveAdmin: true });
  const bad = await handleWith(req('POST', 'action=registration_requests', JSON.stringify({ token: 'x'.repeat(43), decision: 'supprimer' })), deps(store, admin));
  assert.equal(bad.status, 400);
});

test('arbitrage : case cochée par un admin (qui, quand, commentaire), commentaire modifiable, décochée ; lien parent', async () => {
  const store = memStore();
  const admin = caller({ vpdiveAdmin: true });
  const post = (body: object) => handleWith(req('POST', 'action=arbitrage_checks', JSON.stringify(body)), deps(store, admin));
  const key = 'lic:A-16-733717|unpaid';
  let res = (await (await post({ key, checked: true, comment: 'payée en espèces' })).json()) as { checks: Record<string, { by: string; comment: string }> };
  assert.equal(res.checks[key]?.by, 'Sue Per');
  assert.equal(res.checks[key]?.comment, 'payée en espèces');
  res = (await (await post({ key, comment: 'payée en espèces le 12/09' })).json()) as typeof res;
  assert.equal(res.checks[key]?.comment, 'payée en espèces le 12/09');
  res = (await (await post({ key, checked: false })).json()) as typeof res;
  assert.deepEqual(res.checks, {});
  assert.equal((await post({ key: 'nimporte', checked: true })).status, 400);
  // Écart accepté : l'empreinte des valeurs est gardée (l'écart revient si elles changent) ; rien d'autre qu'une empreinte.
  const gap = 'lic:A-16-733717|2027|gap-insurance';
  res = (await (await post({ key: gap, checked: true, sig: 'x1y2' })).json()) as typeof res;
  assert.equal((res.checks[gap] as { sig?: string } | undefined)?.sig, 'x1y2');
  assert.equal((await post({ key: gap, checked: true, sig: '<script>' })).status, 400);
  await post({ key: gap, checked: false });
  const member = caller({ uct: PLAIN, email: 'plain@club.fr' });
  assert.equal((await handleWith(req('GET', 'action=arbitrage_checks'), deps(store, member))).status, 403);
  assert.equal((await handleWith(req('GET', 'action=vpdive_index'), deps(store, member))).status, 403);
  const link = await handleWith(req('POST', 'action=member_links', JSON.stringify({ key: 'ha:petit tom|2012-05-05', uct: OTHER, relation: 'parent' })), deps(store, admin));
  assert.equal(((await link.json()) as { links: Record<string, { relation?: string }> }).links['ha:petit tom|2012-05-05']?.relation, 'parent');
  // Journal des écritures VPDive.
  const write = (body: object) => handleWith(req('POST', 'action=member_writes', JSON.stringify(body)), deps(store, admin));
  assert.equal((await write({ uct: OTHER, name: 'MARTIN Léa', kinds: ['season', 'DROP TABLE'], ok: true, message: 'écrit', before: { seasons: [2026] } })).status, 200);
  assert.equal((await write({ uct: 'x', kinds: [] })).status, 400);
  const log = (await (await handleWith(req('GET', 'action=member_writes'), deps(store, admin))).json()) as { writes: { kinds: string[]; by: string; before: unknown }[] };
  assert.deepEqual(log.writes[0]?.kinds, ['season']);
  assert.equal(log.writes[0]?.by, 'Sue Per');
  assert.deepEqual(log.writes[0]?.before, { seasons: [2026] });
  assert.equal((await handleWith(req('GET', 'action=member_writes'), deps(store, member))).status, 403);
});

// ── Durées de conservation ──

test('conservation : sorties 2 ans, exports FFESSM et rapprochements ~13 mois, rôles et brevets sans limite', async () => {
  const store = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }) });
  const d = deps(store);
  const days = (key: string) => {
    const until = store.state.expires[key];
    return until === undefined ? null : Math.round((until - Date.now()) / 86_400_000);
  };
  assert.equal((await handleWith(outingPost({ dives: [] }, 0), d)).status, 200);
  assert.equal(days(`club:12:outing:${EV}`), 730);
  await handleWith(req('POST', 'action=ffessm&kind=brevets', JSON.stringify({ rows: [], period: 'x' })), d);
  await handleWith(req('POST', 'action=ffessm', JSON.stringify({ rows: [], period: 'x' })), d);
  assert.equal(days('club:12:ffessm'), 395);
  assert.equal(days('club:12:ffessm-brevets'), 395);
  await handleWith(req('POST', 'action=member_links', JSON.stringify({ key: 'lic:A-1', uct: OTHER })), d);
  assert.equal(days('club:12:member-links'), null, 'rapprochements choisis : gardés d’une saison à l’autre (ADR 0001)');
  await handleWith(req('POST', 'action=role', JSON.stringify({ uct: OTHER, admin: true })), d);
  await handleWith(req('POST', 'action=brevet_map', JSON.stringify({ brevet: 'N2', levels: ['Niveau 2'] })), d);
  assert.equal(days('club:12:roles'), null, 'rôles : pas d’expiration');
  assert.equal(days('club:12:brevet-map'), null, 'brevets : pas d’expiration');
  assert.equal(days('club:12:known'), null);
  assert.equal(store.locks.size, 0, 'tous les verrous relâchés');
});

test('membres connus : ceux pas revus depuis 18 mois sont retirés à l’écriture', async () => {
  const old = new Date(Date.now() - 600 * 86_400_000).toISOString();
  const recent = new Date(Date.now() - 400 * 86_400_000).toISOString();
  const store = memStore({
    'club:12:known': {
      [OLD]: { email: 'old@x.fr', name: 'Old', vpdiveAdmin: true, lastSeen: old },
      [OTHER]: { email: 'o@x.fr', name: 'O', vpdiveAdmin: false, lastSeen: recent },
    },
  });
  await handleWith(req('GET', 'action=me'), deps(store));
  const k = store.data.get('club:12:known') as KnownMap;
  assert.deepEqual(Object.keys(k).sort(), [OTHER, SUPER].sort());
});

// ── Écritures concurrentes ──

test('documents partagés : deux enregistrements simultanés ne se perdent pas ; verrou tenu → 409', async () => {
  const store = memStore();
  const admin = deps(store, caller({ vpdiveAdmin: true }));
  await handleWith(req('GET', 'action=me'), admin);
  const post = (q: string, body: object) => handleWith(req('POST', q, JSON.stringify(body)), admin);
  const results = await Promise.all([
    post('action=member_links', { key: 'lic:A', uct: OTHER }),
    post('action=member_links', { key: 'lic:B', uct: PLAIN }),
    post('action=arbitrage_checks', { key: 'lic:A|unpaid', checked: true }),
    post('action=arbitrage_checks', { key: 'lic:B|unpaid', checked: true }),
    post('action=docs_ignored', { uct: OTHER, ignore: true }),
    post('action=docs_ignored', { uct: PLAIN, ignore: true }),
    post('action=brevet_map', { brevet: 'N1', levels: ['Niveau 1'] }),
    post('action=brevet_map', { brevet: 'N2', levels: ['Niveau 2'] }),
  ]);
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200, 200, 200, 200]);
  assert.deepEqual(Object.keys(store.data.get('club:12:member-links') as object).sort(), ['lic:A', 'lic:B']);
  assert.deepEqual(Object.keys(store.data.get('club:12:arbitrage-checks') as object).sort(), ['lic:A|unpaid', 'lic:B|unpaid']);
  assert.deepEqual(Object.keys(store.data.get('club:12:docs-ignored') as object).sort(), [OTHER, PLAIN].sort());
  assert.deepEqual(Object.keys(store.data.get('club:12:brevet-map') as object).sort(), ['N1', 'N2']);

  // Rôles : deux super-admins en même temps.
  const roles = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }) });
  const both = await Promise.all([
    handleWith(req('POST', 'action=role', JSON.stringify({ uct: OTHER, admin: true })), deps(roles)),
    handleWith(req('POST', 'action=role', JSON.stringify({ uct: PLAIN, admin: true })), deps(roles)),
  ]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  assert.deepEqual((roles.data.get('club:12:roles') as RolesDoc).admins.sort(), [OTHER, PLAIN].sort());

  // Verrou jamais libéré : 409 explicite, rien d'écrit.
  const busy = memStore({}, { lock: async (key) => !key.endsWith('member-links:lock') });
  const res = await handleWith(req('POST', 'action=member_links', JSON.stringify({ key: 'lic:A', uct: OTHER })), deps(busy, caller({ vpdiveAdmin: true })));
  assert.equal(res.status, 409);
  assert.match(((await res.json()) as { error: string }).error, /en même temps/);
  assert.equal(busy.data.get('club:12:member-links'), undefined);
});

// ── Journal des écritures ──

test('journal des écritures : liste, 300 dernières dans l’ordre chronologique, fiche d’avant ≤ 8 Ko', async () => {
  const store = memStore();
  const admin = deps(store, caller({ vpdiveAdmin: true }));
  const write = (n: number, before: unknown = { n }) =>
    handleWith(req('POST', 'action=member_writes', JSON.stringify({ uct: OTHER, name: `n${n}`, kinds: ['season'], ok: true, message: '', before })), admin);
  for (let n = 1; n <= 305; n++) assert.equal((await write(n)).status, 200);
  const log = (await (await handleWith(req('GET', 'action=member_writes'), admin)).json()) as { writes: { name: string }[] };
  assert.equal(log.writes.length, 300);
  assert.equal(log.writes[0]?.name, 'n6', 'le plus ancien gardé en premier');
  assert.equal(log.writes[299]?.name, 'n305', 'le plus récent en dernier');
  assert.equal((store.data.get('club:12:member-writes-log') as unknown[]).length, 300, 'la liste est plafonnée');
  assert.equal(Math.round((store.state.expires['club:12:member-writes-log']! - Date.now()) / 86_400_000), 365);

  const big = await write(1, { blob: 'x'.repeat(9_000) });
  assert.equal(big.status, 413);
  assert.match(((await big.json()) as { error: string }).error, /8 Ko/);
});

test('journal des écritures : les entrées de plus d’un an disparaissent', async () => {
  const old = (name: string, daysAgo: number) => ({ uct: OTHER, name, kinds: [], ok: true, message: '', before: null, by: 'X', at: new Date(Date.now() - daysAgo * 86_400_000).toISOString() });
  const store = memStore();
  for (const w of [old('vieux', 400), old('a', 30), old('b', 10)]) await store.listPush('club:12:member-writes-log', w, { max: 300 });
  const admin = deps(store, caller({ vpdiveAdmin: true }));
  let log = (await (await handleWith(req('GET', 'action=member_writes'), admin)).json()) as { writes: { name: string }[] };
  assert.deepEqual(log.writes.map((w) => w.name), ['a', 'b'], 'plus d’un an : non rendu');
  await handleWith(req('POST', 'action=member_writes', JSON.stringify({ uct: OTHER, name: 'c', kinds: [], ok: true })), admin);
  assert.deepEqual((store.data.get('club:12:member-writes-log') as { name: string }[]).map((w) => w.name), ['c', 'b', 'a'], 'le vieux est retiré de la liste');
  log = (await (await handleWith(req('GET', 'action=member_writes'), admin)).json()) as typeof log;
  assert.deepEqual(log.writes.map((w) => w.name), ['a', 'b', 'c']);
});

// ── Erreurs du navigateur ──

test('client_error : 204, une ligne JSON sans paramètres d’adresse, accessible à un simple membre, quota par instance', async () => {
  resetClientErrorQuota();
  const store = memStore();
  const member = deps(store, caller({ uct: PLAIN, email: 'plain@club.fr' }));
  const send = (body: object) => handleWith(req('POST', 'action=client_error', JSON.stringify(body)), member);
  const lines = await captureLogs(async () => {
    const res = await send({ message: 'x is undefined', stack: 'at A\n'.repeat(2000), url: 'https://app.fr/sorties?token=abc#/admin', where: 'ErrorBoundary' });
    assert.equal(res.status, 204);
    for (let i = 0; i < 40; i++) assert.equal((await send({ message: `boom ${i}` })).status, 204);
  });
  const errors = lines.filter((l) => l.action === 'client_error' && l.level === 'error');
  assert.equal(errors.length, 30, 'quota : 30 par minute et par instance');
  const first = errors[0]!;
  assert.equal(first.message, 'x is undefined');
  assert.equal(first.url, '/sorties#/admin');
  assert.equal(first.where, 'ErrorBoundary');
  assert.ok(String(first.stack).length <= 4000);
  assert.deepEqual(store.writes, [], 'rien d’écrit dans le stockage');
  assert.equal((await handleWith(req('POST', 'action=client_error', 'x'.repeat(30_000)), member)).status, 413);
  resetClientErrorQuota();
});

// ── Fiches de suivi de formation ──

test('fiches de suivi : admins seulement, même pour un encadrant des séances', async () => {
  const ID = 'N1.uct_eleve';
  const summary = { id: ID, student: 'uct:eleve', name: 'Élève', level: 'N1', sessions: 1, todo: [], teachers: [`uct:${PLAIN}`] };
  const store = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }), 'club:12:fiches': { [ID]: summary } });
  const teacher = caller({ uct: PLAIN, id: 2 });

  for (const [method, query] of [['GET', 'action=training'], ['GET', `action=training&fiche=${ID}`], ['POST', `action=training&fiche=${ID}`]] as const) {
    const res = await handleWith(req(method, query, '{"op":"fill"}'), deps(store, teacher));
    assert.equal(res.status, 403, `${method} ${query}`);
  }

  const admin = await handleWith(req('GET', 'action=training'), deps(store));
  assert.equal(admin.status, 200);
  assert.deepEqual(((await admin.json()) as { fiches: { id: string }[] }).fiches.map((x) => x.id), [ID]);
});

// ── Agenda participatif, groupes de travail, flux d'abonnement (server/communityRoutes.ts) ──

test('agenda participatif : un membre propose, un admin valide, le flux public le montre', async () => {
  const store = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }) });
  const member = caller({ uct: PLAIN, name: 'Paul', email: 'paul@club.fr' });
  const event = { title: 'Nettoyage', start: '2027-03-06T09:00:00.000Z', end: '2027-03-06T12:00:00.000Z' };

  const proposed = await (await handleWith(req('POST', 'action=club_events', JSON.stringify({ op: 'propose', event })), deps(store, member))).json();
  assert.equal(proposed.event.status, 'pending');

  // Un membre ne valide pas, ne voit pas les agendas importés.
  assert.equal((await handleWith(req('POST', 'action=club_events', JSON.stringify({ op: 'review', id: proposed.event.id, approve: true })), deps(store, member))).status, 403);
  assert.equal((await handleWith(req('GET', 'action=calendar_feeds'), deps(store, member))).status, 403);

  assert.equal((await handleWith(req('POST', 'action=club_events', JSON.stringify({ op: 'review', id: proposed.event.id, approve: true })), deps(store))).status, 200);

  const { token } = await (await handleWith(req('GET', 'action=ical_link'), deps(store, member))).json();
  assert.match(token, /^[\w-]{43}$/);
  // Lien public : aucune session VPDive demandée.
  const noSession: Deps = { ...deps(store, member), identify: async () => assert.fail('pas de session pour le flux') };
  const feed = await handleWith(new Request(`http://localhost/api/app?action=ical&t=${token}`), noSession);
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get('content-type') ?? '', /text\/calendar/);
  assert.match(await feed.text(), /SUMMARY:Nettoyage/);

  // Nouveau lien : l'ancien ne marche plus.
  await handleWith(req('POST', 'action=ical_link', JSON.stringify({ op: 'reset' })), deps(store, member));
  assert.equal((await handleWith(new Request(`http://localhost/api/app?action=ical&t=${token}`), noSession)).status, 404);
});

test('lien « Mes événements » : deux premières visites simultanées donnent le même jeton, aucun lien orphelin', async () => {
  const base = memoryStore();
  // Écriture lente du lien : la seconde visite arrive pendant que la première crée le sien.
  const store: Store = { ...base, set: async (key, value, options) => (key.startsWith('ical:') && (await new Promise((r) => setTimeout(r, 300))), base.set(key, value, options)) };
  const member = caller({ uct: PLAIN, email: 'plain@club.fr' });
  const [a, b] = await Promise.all([0, 1].map(async () => (await (await handleWith(req('GET', 'action=ical_link'), deps(store, member))).json()).token));
  assert.equal(a, b);
  assert.deepEqual(Object.keys(base.state.values).filter((k) => k.startsWith('ical:')), [`ical:${a}`]);
});

test('lien « Mes événements » : après une restauration (clé ical:<jeton> perdue), le même lien remarche à la visite suivante', async () => {
  const store = memoryStore();
  const member = caller({ uct: PLAIN, email: 'plain@club.fr' });
  const { token } = await (await handleWith(req('GET', 'action=ical_link'), deps(store, member))).json();
  // La sauvegarde ne garde que club:* : la restauration perd ical:<jeton>.
  await store.del(`ical:${token}`);
  const noSession: Deps = { ...deps(store, member), identify: async () => assert.fail('pas de session pour le flux') };
  assert.equal((await handleWith(new Request(`http://localhost/api/app?action=ical&t=${token}`), noSession)).status, 404);

  const again = await (await handleWith(req('GET', 'action=ical_link'), deps(store, member))).json();
  assert.equal(again.token, token);
  assert.equal((await handleWith(new Request(`http://localhost/api/app?action=ical&t=${token}`), noSession)).status, 200);
});

test('projets : créés par un membre dans un thème, actions et fil réservés aux membres ; visuel de thème par un super-admin', async () => {
  const store = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }) });
  const paul = caller({ uct: PLAIN, name: 'Paul', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé', email: 'zoe@club.fr' });
  const post = (query: string, body: unknown, who?: Caller) => handleWith(req('POST', query, JSON.stringify(body)), deps(store, who));

  assert.equal((await post('action=groups', { op: 'create', group: { name: 'Posidonie' } }, paul)).status, 400);
  const created = await (await post('action=groups', { op: 'create', group: { name: 'Posidonie', themeId: 'sciences' } }, paul)).json();
  const id = created.id as string;

  // Zoé n'en est pas : ni action, ni message, ni modification.
  const action = { title: 'Comptage', start: '2027-03-06', end: '2027-03-06', allDay: true, groupId: id };
  assert.equal((await post('action=club_events', { op: 'propose', event: action }, zoe)).status, 403);
  assert.equal((await post('action=thread', { op: 'post', id, text: 'Salut' }, zoe)).status, 403);
  assert.equal((await post('action=groups', { op: 'update', id, group: { name: 'X', themeId: 'vie' } }, zoe)).status, 403);

  assert.equal((await post('action=groups', { op: 'join', id }, zoe)).status, 200);
  assert.equal((await (await post('action=club_events', { op: 'propose', event: action }, zoe)).json()).event.status, 'pending');
  assert.equal((await (await post('action=thread', { op: 'post', id, text: 'Salut' }, zoe)).json()).messages.length, 1);

  // Un membre du projet en ajoute un autre, sans validation ; qui n'en est pas ne peut pas. Chacun peut le quitter.
  const lea = { uct: 'lea-uct-'.padEnd(24, 'l'), name: 'Léa' };
  const outsider = caller({ uct: 'max-uct-'.padEnd(24, 'm'), name: 'Max', email: 'max@club.fr' });
  assert.equal((await post('action=groups', { op: 'add', id, member: lea }, outsider)).status, 403);
  const added = await (await post('action=groups', { op: 'add', id, member: lea }, zoe)).json();
  const membersOf = (groups: { id: string; members: { uct: string }[] }[]) => groups.find((g) => g.id === id)!.members.map((m) => m.uct);
  assert.ok(membersOf(added.groups).includes(lea.uct));
  assert.equal((await post('action=groups', { op: 'add', id, member: { uct: 'court', name: 'X' } }, zoe)).status, 400);
  const left = await (await post('action=groups', { op: 'leave', id }, caller({ uct: lea.uct, name: 'Léa', email: 'lea@club.fr' }))).json();
  assert.ok(!membersOf(left.groups).includes(lea.uct));

  // Visuel d'un thème : super-admin seulement, relu par tous.
  const image = 'data:image/jpeg;base64,AAAA';
  assert.equal((await post('action=themes&op=cover', { id: 'sciences', image }, paul)).status, 403);
  const themes = await (await post('action=themes&op=cover', { id: 'sciences', image })).json();
  assert.ok(themes.themes.find((t: { id: string }) => t.id === 'sciences').cover);
  assert.equal((await (await handleWith(req('GET', 'action=cover&theme=sciences'), deps(store, zoe))).json()).image, image);
  // Nom d'un thème : super-admin seulement ; vide, il revient à celui de l'appli.
  assert.equal((await post('action=themes', { op: 'rename', id: 'com', name: 'Com & réseaux' }, paul)).status, 403);
  const renamed = await (await post('action=themes', { op: 'rename', id: 'com', name: 'Com & réseaux' })).json();
  assert.equal(renamed.themes.find((t: { id: string }) => t.id === 'com').name, 'Com & réseaux');
  assert.ok(renamed.themes.find((t: { id: string }) => t.id === 'sciences').cover, 'le visuel reste');
  const reset = await (await post('action=themes', { op: 'rename', id: 'com', name: '  ' })).json();
  assert.equal(reset.themes.find((t: { id: string }) => t.id === 'com').name, null);
  await post('action=themes&op=cover', { id: 'sciences', image: null });
  assert.equal((await handleWith(req('GET', 'action=cover&theme=sciences'), deps(store, zoe))).status, 404);
});

test('agendas importés : lus, filtrés sur la période, adresse jamais renvoyée', async () => {
  const store = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }) });
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:a', 'DTSTART:20270306T090000Z', 'DTEND:20270306T100000Z', 'SUMMARY:AG du club', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const secret = 'https://calendar.google.com/calendar/ical/secret-1234/private-abcd/basic.ics';
  const d: Deps = { ...deps(store), fetchFeed: async () => ics };
  const added = await (await handleWith(req('POST', 'action=calendar_feeds', JSON.stringify({ op: 'add', name: 'Google du club', url: secret })), d)).json();
  assert.equal(added.feeds[0].host, 'calendar.google.com');
  assert.ok(!JSON.stringify(added).includes('secret-1234'));
  const month = await (await handleWith(req('GET', 'action=club_events&from=2027-03-01&to=2027-03-31'), { ...d, identify: async () => caller({ uct: PLAIN }) })).json();
  assert.deepEqual(month.external.map((e: { title: string; feedName: string }) => [e.title, e.feedName]), [['AG du club', 'Google du club']]);
  const other = await (await handleWith(req('GET', 'action=club_events&from=2027-04-01&to=2027-04-30'), d)).json();
  assert.equal(other.external.length, 0);
});

test('agenda importé en panne : l’échec est gardé quelques minutes, l’agenda n’est pas relu à chaque chargement', async () => {
  const store = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }) });
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'END:VCALENDAR'].join('\r\n');
  let reads = 0;
  let down = false;
  const d: Deps = { ...deps(store), fetchFeed: async () => (reads++, down ? Promise.reject(new Error('timeout')) : ics) };
  await handleWith(req('POST', 'action=calendar_feeds', JSON.stringify({ op: 'add', name: 'Google du club', url: 'https://calendar.google.com/calendar/ical/x/basic.ics' })), d);
  down = true;
  reads = 0;
  for (let i = 0; i < 2; i++) {
    const r = await (await handleWith(req('GET', 'action=club_events&from=2027-03-01&to=2027-03-31'), d)).json();
    assert.deepEqual(r.failed, ['Google du club']);
  }
  assert.equal(reads, 1);
});

test('mes groupes : les projets dont on est membre, avec leur dernier message raccourci, sans lire chaque fil', async () => {
  const store = memStore();
  const paul = caller({ uct: PLAIN, name: 'Paul', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé', email: 'zoe@club.fr' });
  const post = (query: string, body: unknown, who: Caller) => handleWith(req('POST', query, JSON.stringify(body)), deps(store, who));
  const create = async (name: string, who: Caller) => (await (await post('action=groups', { op: 'create', group: { name, themeId: 'sciences' } }, who)).json()).id as string;
  const mine = async (who: Caller) => (await handleWith(req('GET', 'action=my_groups'), deps(store, who))).json();

  const posidonie = await create('Posidonie', paul);
  const silence = await create('Silence', paul);
  const bureau = await create('Bureau', zoe);
  await post('action=groups', { op: 'join', id: posidonie }, zoe);
  await post('action=thread', { op: 'post', id: posidonie, text: 'Premier' }, paul);
  await post('action=thread', { op: 'post', id: posidonie, text: `Comptage samedi ${'très '.repeat(60)}long` }, zoe);
  await post('action=thread', { op: 'post', id: bureau, text: 'Réunion' }, zoe);

  const r = await mine(paul);
  assert.deepEqual(r.groups.map((g: { id: string }) => g.id).sort(), [posidonie, silence].sort(), 'pas le Bureau : Paul n’en est pas');
  const p = r.groups.find((g: { id: string }) => g.id === posidonie);
  assert.equal(p.name, 'Posidonie');
  assert.deepEqual(p.members.map((m: { name: string }) => m.name), ['Paul', 'Zoé']);
  assert.equal(p.last.by.name, 'Zoé');
  assert.ok(p.last.text.startsWith('Comptage samedi très'));
  assert.ok(p.last.text.length <= 120, 'texte raccourci');
  assert.ok(p.last.at);
  assert.equal(r.groups.find((g: { id: string }) => g.id === silence).last, null);
  assert.deepEqual((await mine(zoe)).groups.map((g: { name: string }) => g.name).sort(), ['Bureau', 'Posidonie']);
});

test('non-lus des groupes : les messages des autres arrivés depuis qu’on est dans le groupe, jamais les siens', async () => {
  const store = memStore();
  const paul = caller({ uct: PLAIN, name: 'Paul', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé', email: 'zoe@club.fr' });
  const post = (query: string, body: unknown, who: Caller) => handleWith(req('POST', query, JSON.stringify(body)), deps(store, who));
  const say = (id: string, text: string, who: Caller) => post('action=thread', { op: 'post', id, text }, who);
  const unread = async (who: Caller, id: string) =>
    ((await (await handleWith(req('GET', 'action=my_groups'), deps(store, who))).json()).groups as { id: string; unread: number }[]).find((g) => g.id === id)?.unread;

  const id = (await (await post('action=groups', { op: 'create', group: { name: 'Posidonie', themeId: 'sciences' } }, paul)).json()).id as string;
  await say(id, 'Premier', paul);
  await post('action=groups', { op: 'join', id }, zoe);
  await say(id, 'A', zoe);
  await say(id, 'B', zoe);
  await say(id, 'C', paul);

  assert.equal(await unread(paul, id), 2, 'A et B ; ni Premier ni C, les siens');
  assert.equal(await unread(zoe, id), 1, 'C ; Premier était là avant son arrivée');
});

test('non-lus des groupes : ouvrir le groupe sur un appareil le marque lu sur l’autre ; un non-membre ne marque rien', async () => {
  const store = memStore();
  const paul = caller({ uct: PLAIN, name: 'Paul', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé', email: 'zoe@club.fr' });
  // Deux appareils de Paul : deux sessions distinctes, le même membre.
  const phone = () => deps(store, paul);
  const computer = () => deps(store, { ...paul });
  const post = (query: string, body: unknown, who: Caller) => handleWith(req('POST', query, JSON.stringify(body)), deps(store, who));
  const say = (id: string, text: string, who: Caller) => post('action=thread', { op: 'post', id, text }, who);
  const unread = async (d: ReturnType<typeof deps>, id: string) =>
    ((await (await handleWith(req('GET', 'action=my_groups'), d)).json()).groups as { id: string; unread: number }[]).find((g) => g.id === id)?.unread;
  const open = (id: string, d: ReturnType<typeof deps>) => handleWith(req('GET', `action=thread&id=${id}&read=1`), d);

  const id = (await (await post('action=groups', { op: 'create', group: { name: 'Posidonie', themeId: 'sciences' } }, zoe)).json()).id as string;
  await post('action=groups', { op: 'join', id }, paul);
  await say(id, 'A', zoe);
  await say(id, 'B', zoe);
  assert.equal(await unread(computer(), id), 2);

  const opened = await (await open(id, phone())).json();
  assert.deepEqual(opened.messages.map((m: { text: string }) => m.text), ['A', 'B']);
  assert.equal(await unread(computer(), id), 0, 'lu sur le téléphone, lu sur l’ordinateur');

  await say(id, 'C', zoe);
  assert.equal(await unread(computer(), id), 1);
  await open(id, phone());
  assert.equal(await unread(phone(), id), 0, 'reçu pendant que le groupe est ouvert : relu au passage');

  const bureau = (await (await post('action=groups', { op: 'create', group: { name: 'Bureau', themeId: 'vie' } }, zoe)).json()).id as string;
  await say(bureau, 'Secret', zoe);
  assert.equal((await open(bureau, phone())).status, 403);
});

test('non-lus des groupes : deux groupes ouverts au même instant sur deux appareils restent lus tous les deux', async () => {
  const store = memStore();
  const paul = caller({ uct: PLAIN, name: 'Paul', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé', email: 'zoe@club.fr' });
  const post = (query: string, body: unknown, who: Caller) => handleWith(req('POST', query, JSON.stringify(body)), deps(store, who));
  const unread = async (id: string) =>
    ((await (await handleWith(req('GET', 'action=my_groups'), deps(store, paul))).json()).groups as { id: string; unread: number }[]).find((g) => g.id === id)?.unread;
  const make = async (name: string) => {
    const id = (await (await post('action=groups', { op: 'create', group: { name, themeId: 'vie' } }, zoe)).json()).id as string;
    await post('action=groups', { op: 'join', id }, paul);
    await post('action=thread', { op: 'post', id, text: `Bonjour ${name}` }, zoe);
    return id;
  };
  const a = await make('A');
  const b = await make('B');
  const read = (id: string) => handleWith(req('GET', `action=thread&id=${id}&read=1`), deps(store, { ...paul }));
  const [ra, rb] = await Promise.all([read(a), read(b)]);
  assert.deepEqual([ra.status, rb.status], [200, 200]);
  assert.deepEqual([await unread(a), await unread(b)], [0, 0]);
});

test('groupes : le nom d’un membre ajouté est celui que l’appli connaît, pas celui envoyé par qui l’ajoute', async () => {
  const store = memStore();
  const paul = caller({ uct: PLAIN, name: 'Paul', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé Durand', email: 'zoe@club.fr' });
  const lea = { uct: 'lea-uct-'.padEnd(24, 'l'), name: 'Léa Petit' };
  const max = caller({ uct: 'max-uct-'.padEnd(24, 'm'), name: 'Max Leroy', email: 'max@club.fr' });
  const post = (query: string, body: unknown, who: Caller) => handleWith(req('POST', query, JSON.stringify(body)), deps(store, who));
  await handleWith(req('GET', 'action=my_groups'), deps(store, zoe));
  await handleWith(req('GET', 'action=my_groups'), deps(store, max));
  const id = (await (await post('action=groups', { op: 'create_chat', name: 'Bureau', members: [{ uct: zoe.uct, name: 'Faux nom' }, lea] }, paul)).json()).id as string;
  await post('action=groups', { op: 'add', id, member: { uct: max.uct, name: 'Autre faux nom' } }, paul);
  const groups = (await (await handleWith(req('GET', 'action=my_groups'), deps(store, paul))).json()).groups as { id: string; members: { name: string }[] }[];
  assert.deepEqual(groups.find((g) => g.id === id)!.members.map((m) => m.name), ['Paul', 'Zoé Durand', 'Léa Petit', 'Max Leroy'], 'Léa n’a jamais ouvert l’appli : le nom choisi reste');
});

test('groupes libres : créés depuis la Messagerie avec leurs membres, privés, absents d’Engagement', async () => {
  const store = memStore({ 'club:12:roles': rolesDoc({ superAdmins: [SUPER] }) });
  const paul = caller({ uct: PLAIN, name: 'Paul', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé', email: 'zoe@club.fr' });
  const max = caller({ uct: 'max-uct-'.padEnd(24, 'm'), name: 'Max', email: 'max@club.fr' });
  const lea = { uct: 'lea-uct-'.padEnd(24, 'l'), name: 'Léa' };
  const post = (query: string, body: unknown, who?: Caller) => handleWith(req('POST', query, JSON.stringify(body)), deps(store, who));
  const get = (query: string, who?: Caller) => handleWith(req('GET', query), deps(store, who));
  const mine = async (who: Caller) => ((await (await get('action=my_groups', who)).json()).groups as { id: string; name: string; chat?: boolean }[]);

  assert.equal((await post('action=groups', { op: 'create_chat', name: '  ', members: [] }, paul)).status, 400);
  const created = await (await post('action=groups', { op: 'create_chat', name: 'Bureau', members: [{ uct: zoe.uct, name: 'Zoé' }] }, paul)).json();
  const id = created.id as string;

  // Engagement ne liste que les projets ; la Messagerie de chaque membre a le groupe.
  assert.ok(!(await (await get('action=groups', paul)).json()).groups.some((g: { id: string }) => g.id === id));
  assert.deepEqual((await mine(zoe)).map((g) => [g.name, g.chat]), [['Bureau', true]]);
  assert.deepEqual(await mine(max), []);

  // Privé : qui n'en est pas ne le lit pas, ne le rejoint pas seul, n'y écrit pas ; un admin le lit.
  await post('action=thread', { op: 'post', id, text: 'Ordre du jour' }, zoe);
  assert.equal((await get(`action=thread&id=${id}`, max)).status, 403);
  assert.equal((await get(`action=thread&id=${id}`)).status, 200);
  assert.equal((await post('action=groups', { op: 'join', id }, max)).status, 403);
  assert.equal((await post('action=thread', { op: 'post', id, text: 'Coucou' }, max)).status, 403);

  // Un membre en ajoute un autre ; chacun peut le quitter.
  assert.equal((await post('action=groups', { op: 'add', id, member: lea }, max)).status, 403);
  assert.equal((await post('action=groups', { op: 'add', id, member: lea }, zoe)).status, 200);
  assert.equal((await post('action=groups', { op: 'leave', id }, zoe)).status, 200);
  assert.deepEqual(await mine(zoe), []);

  // Renommer, supprimer : son créateur ou un admin.
  const leaCaller = caller({ uct: lea.uct, name: 'Léa', email: 'lea@club.fr' });
  assert.equal((await post('action=groups', { op: 'update', id, group: { name: 'Bureau 2027' } }, leaCaller)).status, 403);
  assert.equal((await post('action=groups', { op: 'update', id, group: { name: 'Bureau 2027' } }, paul)).status, 200);
  assert.deepEqual((await mine(leaCaller)).map((g) => g.name), ['Bureau 2027']);
  assert.equal((await post('action=groups', { op: 'delete', id }, leaCaller)).status, 403);
  assert.equal((await post('action=groups', { op: 'delete', id }, paul)).status, 200);
  assert.deepEqual(await mine(leaCaller), []);
  assert.equal((await get(`action=thread&id=${id}`)).status, 200, 'fil effacé avec le groupe');
  assert.deepEqual((await (await get(`action=thread&id=${id}`)).json()).messages, []);
});

test('notifications : chaque message de groupe prévient les autres membres sur leurs appareils abonnés ; un appareil disparu est oublié', async () => {
  const store = memStore();
  const sent: { endpoint: string; payload: { title: string; body: string; group: string } }[] = [];
  const gone = new Set<string>();
  const push = {
    publicKey: 'BPublic',
    send: async (sub: { endpoint: string }, payload: string) => {
      if (gone.has(sub.endpoint)) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    },
  };
  const paul = caller({ uct: PLAIN, name: 'Paul Martin', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé Durand', email: 'zoe@club.fr' });
  const max = caller({ uct: 'max-uct-'.padEnd(24, 'm'), name: 'Max', email: 'max@club.fr' });
  const run = (method: 'GET' | 'POST', query: string, body: unknown, who: Caller) =>
    handleWith(req(method, query, body === undefined ? undefined : JSON.stringify(body)), { ...deps(store, who), push });
  const device = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'BKey_abc-123', auth: 'auth_456' } });

  assert.equal((await (await handleWith(req('GET', 'action=push'), deps(store, paul))).json()).publicKey, null, 'sans clés, coupées');
  assert.equal((await (await run('GET', 'action=push', undefined, paul)).json()).publicKey, 'BPublic');
  assert.equal((await run('POST', 'action=push', { op: 'subscribe', subscription: { endpoint: 'http://x', keys: {} } }, paul)).status, 400);
  for (const endpoint of ['https://169.254.169.254/latest', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/x', 'https://user@evil.example/x'])
    assert.equal((await run('POST', 'action=push', { op: 'subscribe', subscription: { ...device('x'), endpoint } }, paul)).status, 400, `${endpoint} : hors des services de notification`);
  for (const endpoint of ['https://updates.push.services.mozilla.com/wpush/v2/a', 'https://web.push.apple.com/QK', 'https://wns2-par02p.notify.windows.com/w/?token=a'])
    assert.equal((await run('POST', 'action=push', { op: 'subscribe', subscription: { ...device('x'), endpoint } }, zoe)).status, 200, endpoint);
  for (const [who, name] of [[paul, 'paul-phone'], [paul, 'paul-pc'], [zoe, 'zoe-phone'], [max, 'max-phone']] as const)
    assert.equal((await run('POST', 'action=push', { op: 'subscribe', subscription: device(name) }, who)).status, 200);

  const id = (await (await run('POST', 'action=groups', { op: 'create_chat', name: 'Bureau', members: [{ uct: zoe.uct, name: 'Zoé Durand' }] }, paul)).json()).id as string;
  await run('POST', 'action=thread', { op: 'post', id, text: 'Réunion\n jeudi' }, zoe);
  assert.deepEqual(sent.map((s) => s.endpoint).sort(), ['https://fcm.googleapis.com/fcm/send/paul-pc', 'https://fcm.googleapis.com/fcm/send/paul-phone'], 'ni l’auteure, ni qui n’est pas du groupe');
  assert.deepEqual(sent[0]!.payload, { title: 'Bureau', body: 'Zoé : Réunion jeudi', group: id });

  // Le téléphone de Paul a désinstallé l'appli : oublié au premier refus.
  sent.length = 0;
  gone.add('https://fcm.googleapis.com/fcm/send/paul-phone');
  await run('POST', 'action=thread', { op: 'post', id, text: 'Rappel' }, zoe);
  gone.clear();
  sent.length = 0;
  await run('POST', 'action=thread', { op: 'post', id, text: 'Dernier rappel' }, zoe);
  assert.deepEqual(sent.map((s) => s.endpoint), ['https://fcm.googleapis.com/fcm/send/paul-pc']);

  // Désabonné (interrupteur coupé ou déconnexion) : plus rien sur cet appareil.
  await run('POST', 'action=push', { op: 'unsubscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/paul-pc' }, paul);
  sent.length = 0;
  await run('POST', 'action=thread', { op: 'post', id, text: 'Encore' }, zoe);
  assert.deepEqual(sent, []);
});

test('modifier un message : son auteur seulement, tant qu’il est du groupe ; ni notification ni non-lu, l’aperçu suit', async () => {
  const store = memStore();
  const sent: string[] = [];
  const push = { publicKey: 'BPublic', send: async (sub: { endpoint: string }) => void sent.push(sub.endpoint) };
  const paul = caller({ uct: PLAIN, name: 'Paul Martin', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé Durand', email: 'zoe@club.fr' });
  const run = (method: 'GET' | 'POST', query: string, body: unknown, who: Caller) =>
    handleWith(req(method, query, body === undefined ? undefined : JSON.stringify(body)), { ...deps(store, who), push });
  const id = (await (await run('POST', 'action=groups', { op: 'create_chat', name: 'Bureau', members: [{ uct: zoe.uct, name: 'Zoé Durand' }] }, paul)).json()).id as string;
  await run('POST', 'action=push', { op: 'subscribe', subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/paul', keys: { p256dh: 'BKey_abc-123', auth: 'auth_456' } } }, paul);
  const posted = await (await run('POST', 'action=thread', { op: 'post', id, text: 'Rdv samdi' }, zoe)).json();
  const message = posted.messages[0].id as string;
  await run('GET', `action=thread&id=${id}&read=1`, undefined, paul);
  sent.length = 0;

  const edited = await (await run('POST', 'action=thread', { op: 'edit', id, message, text: 'Rdv samedi' }, zoe)).json();
  assert.deepEqual(edited.messages.map((m: { text: string; edited?: true }) => [m.text, m.edited]), [['Rdv samedi', true]]);
  assert.deepEqual(sent, [], 'personne n’est prévenu');
  const [mine] = (await (await run('GET', 'action=my_groups', undefined, paul)).json()).groups;
  assert.equal(mine.unread, 0);
  assert.equal(mine.last.text, 'Rdv samedi');

  assert.equal((await run('POST', 'action=thread', { op: 'edit', id, message, text: 'Réécrit' }, paul)).status, 403, 'pas par un autre membre');
  await run('POST', 'action=groups', { op: 'leave', id }, zoe);
  assert.equal((await run('POST', 'action=thread', { op: 'edit', id, message, text: 'Trop tard' }, zoe)).status, 403, 'plus du groupe');
});

test('sourdine : un membre qui coupe un groupe n’en reçoit plus les notifications, les autres si ; il reste membre et garde ses non-lus', async () => {
  const store = memStore();
  const sent: string[] = [];
  const push = { publicKey: 'BPublic', send: async (sub: { endpoint: string }) => void sent.push(sub.endpoint) };
  const paul = caller({ uct: PLAIN, name: 'Paul Martin', email: 'paul@club.fr' });
  const zoe = caller({ uct: 'zoe-uct-'.padEnd(24, 'z'), name: 'Zoé Durand', email: 'zoe@club.fr' });
  const max = caller({ uct: 'max-uct-'.padEnd(24, 'm'), name: 'Max', email: 'max@club.fr' });
  const run = (method: 'GET' | 'POST', query: string, body: unknown, who: Caller) =>
    handleWith(req(method, query, body === undefined ? undefined : JSON.stringify(body)), { ...deps(store, who), push });
  for (const [who, name] of [[paul, 'paul'], [max, 'max']] as const)
    await run('POST', 'action=push', { op: 'subscribe', subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'BKey_abc-123', auth: 'auth_456' } } }, who);
  const members = [{ uct: zoe.uct, name: 'Zoé Durand' }, { uct: max.uct, name: 'Max' }];
  const id = (await (await run('POST', 'action=groups', { op: 'create_chat', name: 'Bureau', members }, paul)).json()).id as string;
  const other = (await (await run('POST', 'action=groups', { op: 'create_chat', name: 'Sortie', members }, paul)).json()).id as string;

  assert.equal((await run('POST', 'action=push', { op: 'mute', id, muted: true }, paul)).status, 200);
  assert.equal((await run('POST', 'action=push', { op: 'mute', id: 'inconnu', muted: true }, paul)).status, 400);
  const outsider = caller({ uct: 'out-uct-'.padEnd(24, 'o'), name: 'Léa', email: 'lea@club.fr' });
  assert.equal((await run('POST', 'action=push', { op: 'mute', id, muted: true }, outsider)).status, 403, 'réservé aux membres');

  await run('POST', 'action=thread', { op: 'post', id, text: 'Réunion' }, zoe);
  assert.deepEqual(sent, ['https://fcm.googleapis.com/fcm/send/max'], 'Paul en sourdine, Max prévenu');
  sent.length = 0;
  await run('POST', 'action=thread', { op: 'post', id: other, text: 'Départ 8 h' }, zoe);
  assert.deepEqual(sent.sort(), ['https://fcm.googleapis.com/fcm/send/max', 'https://fcm.googleapis.com/fcm/send/paul'], 'la sourdine ne vaut que pour son groupe');

  const mine = (await (await run('GET', 'action=my_groups', undefined, paul)).json()).groups as { id: string; muted?: true; unread: number }[];
  assert.deepEqual(mine.find((g) => g.id === id), { ...mine.find((g) => g.id === id), muted: true, unread: 1 });
  assert.equal(mine.find((g) => g.id === other)!.muted, undefined);

  await run('POST', 'action=push', { op: 'mute', id, muted: false }, paul);
  sent.length = 0;
  await run('POST', 'action=thread', { op: 'post', id, text: 'Rappel' }, zoe);
  assert.deepEqual(sent.sort(), ['https://fcm.googleapis.com/fcm/send/max', 'https://fcm.googleapis.com/fcm/send/paul'], 'sourdine levée');
});
