import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Caller } from './auth.js';
import { decideRegistration, registrationRequests } from './registrations.js';

const ORIGIN = 'https://septentrion-env.vpdive.com';
const TOKEN = 'tok'.padEnd(43, 'x');
const OTHER_TOKEN = 'autre'.padEnd(43, 'y');

const caller: Caller = {
  id: 1,
  uct: 'uct'.padEnd(24, 'x'),
  email: 'a@x.fr',
  name: 'A',
  clubId: '12',
  vpdiveAdmin: true,
  headers: { Authorization: 'Bearer jwt', userClubTraceability: 'uct-admin' },
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const html = (status = 200) => new Response('<html></html>', { status, headers: { 'content-type': 'text/html' } });
const row = (token: string) => ({
  token,
  socket: 'sock',
  fullname: 'Léa MARTIN',
  last_name: 'MARTIN',
  first_name: 'Léa',
  email_masked: 'l***@x.fr',
  profile_picture: '/uploads/lea.jpg',
  state: 'club_pending',
  phone: null,
  cellphone: '06 00 00 00 00',
  address: { city: 'Marseille' },
  actions: ['chat', 'accept_member', 'accept_guest', 'refuse', 'delete'],
});

type Route = (url: URL, init: RequestInit | undefined) => Response | Promise<Response>;

/** VPDive simulé : la liste des membres en attente (`pending`) et ses actions. */
async function withVpdive(over: Record<string, Route>, run: (calls: { url: URL; init?: RequestInit }[], pending: Set<string>) => Promise<void>) {
  const pending = new Set([TOKEN, OTHER_TOKEN]);
  const calls: { url: URL; init?: RequestInit }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.origin !== ORIGIN) throw new Error(`site inattendu : ${url.origin}`);
    const route = over[url.pathname];
    if (route) return route(url, init);
    if (url.pathname === '/api/club/users') return json({ success: true, data: { rows: [...pending].map(row), total: pending.size } });
    const act = /^\/api\/club\/users\/([\w-]+)\/(accept|refuse)$/.exec(url.pathname);
    if (act && init?.method === 'POST') {
      pending.delete(act[1]!);
      return json({ success: true });
    }
    throw new Error(`route inattendue : ${url.pathname}`);
  }) as typeof fetch;
  try {
    await run(calls, pending);
  } finally {
    globalThis.fetch = original;
  }
}

const status = (code: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === code && (!re || re.test((e as Error).message));

test('demandes d’inscription : liste des membres en attente (statut 3), lue au nom de l’admin', async () => {
  await withVpdive({}, async (calls) => {
    const list = await registrationRequests(caller);
    assert.equal(list.length, 2);
    assert.deepEqual(list[0], {
      token: TOKEN,
      name: 'Léa MARTIN',
      contact: 'l***@x.fr · 06 00 00 00 00 · Marseille',
      picture: `${ORIGIN}/uploads/lea.jpg`,
      status: 'En attente de votre réponse',
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url.searchParams.get('status'), '3');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer jwt', 'jeton de l’admin');
    assert.equal(headers.userClubTraceability, 'uct-admin');
  });
});

test('photo par défaut de VPDive : pas de photo ; nom recomposé si fullname manque', async () => {
  await withVpdive(
    { '/api/club/users': () => json({ success: true, data: { rows: [{ ...row(TOKEN), fullname: '', profile_picture: '/files/images/default_profile_picture_men.jpg' }, { fullname: 'Sans jeton' }] } }) },
    async () => {
      const [r, ...rest] = await registrationRequests(caller);
      assert.equal(r!.picture, '');
      assert.equal(r!.name, 'MARTIN Léa');
      assert.equal(rest.length, 0, 'une ligne sans jeton est ignorée');
    },
  );
});

test('erreurs : session expirée 401, droits 403 (message de VPDive), pare-feu 429, délai 504, réponse illisible 502', async () => {
  await withVpdive({ '/api/club/users': () => json({ code: 401 }, 401) }, async () => {
    await assert.rejects(registrationRequests(caller), status(401));
  });
  await withVpdive({ '/api/club/users': () => json({ message: 'Accès refusé.' }, 403) }, async () => {
    await assert.rejects(registrationRequests(caller), status(403, /Accès refusé/));
  });
  await withVpdive({ '/api/club/users': () => html(403) }, async () => {
    await assert.rejects(registrationRequests(caller), status(429, /pare-feu/));
  });
  await withVpdive({ '/api/club/users': () => json({ success: true, data: {} }) }, async () => {
    await assert.rejects(registrationRequests(caller), status(502, /illisible/));
  });
  await withVpdive({ '/api/club/users': () => json({ message: 'Cet écran a été remplacé' }, 410) }, async () => {
    await assert.rejects(registrationRequests(caller), status(502, /remplacé/));
  });
  await withVpdive(
    {
      '/api/club/users': () => {
        throw new DOMException('timeout', 'TimeoutError');
      },
    },
    async () => {
      await assert.rejects(registrationRequests(caller), status(504, /VPDive ne répond pas/));
    },
  );
});

test('décision : accepter comme membre ou invité, refuser ; relu ensuite ; déjà traitée 409 ; ignorée 502', async () => {
  await withVpdive({}, async (calls, pending) => {
    const after = await decideRegistration(caller, TOKEN, 'member');
    assert.deepEqual(after.map((r) => r.token), [OTHER_TOKEN]);
    const accept = calls.find((c) => c.url.pathname === `/api/club/users/${TOKEN}/accept`)!;
    assert.deepEqual(JSON.parse(String(accept.init?.body)), { member: 1 });
    assert.ok(!pending.has(TOKEN));
    await assert.rejects(decideRegistration(caller, TOKEN, 'refuse'), status(409));
    await decideRegistration(caller, OTHER_TOKEN, 'guest');
    const guest = calls.find((c) => c.url.pathname === `/api/club/users/${OTHER_TOKEN}/accept`)!;
    assert.deepEqual(JSON.parse(String(guest.init?.body)), { member: 0 });
  });
  await withVpdive({}, async (calls) => {
    await decideRegistration(caller, TOKEN, 'refuse');
    assert.ok(calls.some((c) => c.url.pathname === `/api/club/users/${TOKEN}/refuse` && c.init?.method === 'POST'));
  });
  await withVpdive({ [`/api/club/users/${TOKEN}/refuse`]: () => json({ success: true }) }, async () => {
    await assert.rejects(decideRegistration(caller, TOKEN, 'refuse'), status(502, /toujours en attente/));
  });
  await withVpdive({ [`/api/club/users/${TOKEN}/accept`]: () => json({ success: false, message: 'Quota atteint.' }) }, async () => {
    await assert.rejects(decideRegistration(caller, TOKEN, 'member'), status(502, /Quota atteint/));
  });
  await assert.rejects(decideRegistration(caller, '../../x', 'member'), status(400));
});
