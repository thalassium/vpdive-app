import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOutingSession, type Draft, type OutingStore } from './outingSession';
import type { OutingDoc } from './outing';
import type { CalendarEvent, RosterEntry } from '../services/vpdive';
import type { OutingLock } from '../services/appApi';

const person = (id: string): RosterEntry => ({
  id, name: id, firstname: id, lastname: id, levels: [], display: [], training: [], roles: [], age: 30, waitingList: false, comment: '', medical: { until: null, valid: true },
});
const event = { token: 'evt', title: 'Sortie', start: '2026-12-20T09:00:00', allDay: false } as CalendarEvent;
const lockOf = (mine: boolean, name = mine ? 'Moi' : 'Alice'): OutingLock => ({ uct: name, name, since: '2026-12-20T08:00:00Z', expiresAt: '2026-12-20T08:02:00Z', mine });

/** Erreur HTTP du serveur de l'appli, comme AppApiError. */
class HttpError extends Error {
  constructor(readonly status: number, readonly body: unknown = null) {
    super(`HTTP ${status}`);
  }
}

/** Fausse horloge : les minuteries ne partent qu'avec advance(). */
function fakeClock() {
  let now = Date.parse('2026-12-20T08:00:00Z');
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => new Date(now),
    setTimeout: (fn: () => void, ms: number) => {
      timers.set(++seq, { at: now + ms, fn });
      return seq;
    },
    clearTimeout: (h: unknown) => void timers.delete(h as number),
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        await settle();
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
      await settle();
    },
  };
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** Serveur en mémoire : révision, bail ; `next` force la réponse du prochain appel. */
function memoryStore(init: { doc?: OutingDoc | null; lock?: OutingLock | null } = {}) {
  const calls: string[] = [];
  const server = { doc: init.doc ?? null, rev: init.doc?.rev ?? 0, lock: init.lock ?? null };
  const fail: Partial<Record<'save' | 'acquire' | 'renew' | 'read', unknown>> = {};
  const take = (k: keyof typeof fail) => {
    const e = fail[k];
    delete fail[k];
    if (e) throw e;
  };
  const store: OutingStore = {
    load: async () => ({ roster: [person('a'), person('b')], doc: server.doc, lock: server.lock }),
    read: async () => {
      take('read');
      return { doc: server.doc, lock: server.lock };
    },
    save: async (doc, baseRev) => {
      calls.push(`save@${baseRev}`);
      take('save');
      if (baseRev !== server.rev) throw new HttpError(409, { doc: server.doc });
      server.rev += 1;
      server.doc = { ...doc, rev: server.rev, updatedAt: '2026-12-20T08:00:05Z', updatedBy: 'Moi' };
      return server.doc;
    },
    lease: async (op, opts = {}) => {
      calls.push(opts.force ? `${op}!` : op);
      if (op === 'acquire' || op === 'renew') take(op);
      if (op === 'release') server.lock = null;
      else server.lock = lockOf(true);
      return { lock: server.lock, rev: server.rev };
    },
  };
  return { store, server, calls, fail };
}

function memoryDrafts(initial: Draft | null = null) {
  let draft = initial;
  return {
    read: () => draft,
    write: (d: Draft) => void (draft = d),
    forget: () => void (draft = null),
    get current() {
      return draft;
    },
  };
}

function setup(opts: { doc?: OutingDoc | null; lock?: OutingLock | null; draft?: Draft | null; visible?: () => boolean } = {}) {
  const net = memoryStore(opts);
  const clock = fakeClock();
  const drafts = memoryDrafts(opts.draft ?? null);
  const lost: unknown[] = [];
  const session = createOutingSession({
    event,
    clubName: 'Club',
    me: 'Moi',
    store: net.store,
    drafts,
    clock,
    visible: opts.visible ?? (() => true),
    sessionLost: (e) => (e instanceof Error && e.message === 'session' ? (lost.push(e), true) : false),
  });
  return { session, net, clock, drafts };
}

const rename = (d: OutingDoc): OutingDoc => ({ ...d, header: { ...d.header, bateau: 'Gabian' } });

test('session de sortie : une modification est enregistrée après avoir pris la main, et le brouillon s’efface', async () => {
  const { session, net, clock, drafts } = setup();
  await session.load();
  assert.equal(session.getState().saveState, 'saved');
  session.edit(rename);
  assert.equal(session.getState().saveState, 'pending');
  assert.equal(drafts.current?.doc.header.bateau, 'Gabian', 'la saisie est gardée sur l’appareil');
  await clock.advance(0);
  assert.deepEqual(net.calls, ['acquire', 'save@0']);
  assert.equal(session.getState().saveState, 'saved');
  assert.equal(session.getState().doc?.rev, 1);
  assert.equal(net.server.doc?.header.bateau, 'Gabian');
  assert.equal(drafts.current, null);
});

const saved = (rev: number, bateau = ''): OutingDoc => {
  return { ...baseDoc(), rev, updatedBy: 'Alice', updatedAt: '2026-12-20T07:00:00Z', header: { ...baseDoc().header, bateau } };
};
/** Une fiche enregistrée de deux plongées, telle que la relit l'appli. */
const baseDoc = (): OutingDoc => ({
  settings: { levels: {}, training: {}, excluded: [], seen: ['a', 'b'] },
  header: { etablissement: 'Club', reference: '', bateau: '', pilote: '', dp: '', securite: '', date: '2026-12-20', creneau: 'Matin', lieu: '', accompagnants: '' },
  dives: [
    { id: 'd1', label: 'Plongée 1', plan: null, validated: null, sheets: {}, gas: {} },
    { id: 'd2', label: 'Plongée 2', plan: null, validated: null, sheets: {}, gas: {} },
  ],
  volunteers: {},
  roles: {},
});

test('409 : quelqu’un a enregistré entre-temps ; on garde sa version, ou on écrase avec la sienne', async () => {
  const { session, net, clock } = setup({ doc: saved(3) });
  await session.load();
  net.server.rev = 4;
  net.server.doc = saved(4, 'Alcyon');
  session.edit(rename);
  await clock.advance(0);
  assert.equal(session.getState().saveState, 'conflict');
  assert.equal(session.getState().conflict?.header.bateau, 'Alcyon');
  session.edit((d) => ({ ...d, header: { ...d.header, lieu: 'Riou' } }));
  assert.match(session.getState().notice ?? '', /choisissez d’abord/, 'une modification attend que le conflit soit tranché');

  await session.overwrite();
  assert.equal(session.getState().saveState, 'saved');
  assert.equal(net.server.doc?.header.bateau, 'Gabian', 'ma version, enregistrée sur sa révision');
  assert.equal(net.server.rev, 5);
});

test('409 puis « charger sa version » : sa fiche s’affiche, le brouillon s’efface', async () => {
  const { session, net, clock, drafts } = setup({ doc: saved(3) });
  await session.load();
  net.server.rev = 4;
  net.server.doc = saved(4, 'Alcyon');
  session.edit(rename);
  await clock.advance(0);
  await session.keepTheirs();
  assert.equal(session.getState().saveState, 'saved');
  assert.equal(session.getState().doc?.header.bateau, 'Alcyon');
  assert.equal(drafts.current, null);
  session.edit((d) => ({ ...d, header: { ...d.header, lieu: 'Riou' } }));
  await clock.advance(1000);
  assert.equal(net.server.doc?.header.lieu, 'Riou', 'la suite s’enregistre sur sa révision');
});

test('423 pendant un enregistrement : retour à la version du serveur, la saisie reste proposée en brouillon', async () => {
  const { session, net, clock, drafts } = setup({ doc: saved(3) });
  await session.load();
  session.edit(rename);
  await clock.advance(0);
  assert.equal(net.server.rev, 4);
  net.fail.save = new HttpError(423, { lock: lockOf(false, 'Bob') });
  net.server.lock = lockOf(false, 'Bob');
  session.edit((d) => ({ ...d, header: { ...d.header, lieu: 'Riou' } }));
  await clock.advance(1000);
  const st = session.getState();
  assert.equal(st.saveState, 'saved');
  assert.equal(st.doc?.header.lieu, '', 'la fiche revient à la dernière version enregistrée');
  assert.equal(st.doc?.header.bateau, 'Gabian');
  assert.equal(st.lock?.name, 'Bob');
  assert.match(st.notice ?? '', /^Bob a pris la main/);
  assert.equal(st.draftOffer?.doc.header.lieu, 'Riou');
  assert.equal(drafts.current?.doc.header.lieu, 'Riou');
  session.edit((d) => ({ ...d, header: { ...d.header, lieu: 'Planier' } }));
  assert.match(session.getState().notice ?? '', /Modification ignorée\u00a0: Bob modifie/);
  await clock.advance(8000);
  assert.equal(session.getState().notice, null, 'le message passe');
});

test('main prise par un autre au premier geste : rien n’est enregistré, le brouillon est oublié', async () => {
  const { session, net, clock, drafts } = setup({ doc: saved(3) });
  await session.load();
  net.fail.acquire = new HttpError(423, { lock: lockOf(false, 'Bob') });
  session.edit(rename);
  await clock.advance(0);
  assert.equal(session.getState().doc?.header.bateau, '');
  assert.match(session.getState().notice ?? '', /Bob a commencé à modifier/);
  assert.equal(drafts.current, null);
  assert.ok(!net.calls.some((c) => c.startsWith('save')));
});

test('renouvellement : la main est renouvelée toutes les 30 s onglet visible ; perdue, la fiche est relue', async () => {
  let visible = true;
  const { session, net, clock } = setup({ doc: saved(3), visible: () => visible });
  await session.load();
  session.start();
  session.edit(rename);
  await clock.advance(1000);
  await clock.advance(30_000);
  assert.equal(net.calls.filter((c) => c === 'renew').length, 1);
  visible = false;
  await clock.advance(30_000);
  assert.equal(net.calls.filter((c) => c === 'renew').length, 1, 'onglet caché : pas de renouvellement');
  visible = true;
  net.fail.renew = new HttpError(423, { lock: lockOf(false, 'Bob') });
  net.server.lock = lockOf(false, 'Bob');
  net.server.rev = 5;
  net.server.doc = saved(5, 'Alcyon');
  await clock.advance(30_000);
  const st = session.getState();
  assert.equal(st.notice, 'Bob a pris la main pendant votre absence.');
  assert.equal(st.doc?.header.bateau, 'Alcyon', 'sa version est chargée');
  assert.equal(st.lock?.mine, false);
  session.dispose();
});

test('échec réseau : « non enregistré », puis le nouvel essai enregistre', async () => {
  const { session, net, clock } = setup({ doc: saved(3) });
  await session.load();
  net.fail.save = new HttpError(0);
  session.edit(rename);
  await clock.advance(0);
  assert.equal(session.getState().saveState, 'error');
  await session.flush();
  assert.equal(session.getState().saveState, 'saved');
  assert.equal(net.server.doc?.header.bateau, 'Gabian');
});

test('enregistrement concurrent sur le serveur (retry) : on réessaie de soi-même', async () => {
  const { session, net, clock } = setup({ doc: saved(3) });
  await session.load();
  net.fail.save = new HttpError(503, { retry: true });
  session.edit(rename);
  await clock.advance(0);
  assert.equal(session.getState().saveState, 'error');
  await clock.advance(1500);
  assert.equal(session.getState().saveState, 'saved');
});

test('fermer : ce qui reste part ; « saved » si tout est enregistré, sinon « unsaved »', async () => {
  const ok = setup({ doc: saved(3) });
  await ok.session.load();
  ok.session.edit(rename);
  assert.equal(await ok.session.close(), 'saved');
  assert.equal(ok.net.server.doc?.header.bateau, 'Gabian', 'enregistré sans attendre le délai');

  const ko = setup({ doc: saved(3) });
  await ko.session.load();
  ko.net.fail.save = new HttpError(0);
  ko.session.edit(rename);
  assert.equal(await ko.session.close(), 'unsaved');
  assert.equal(ko.drafts.current?.doc.header.bateau, 'Gabian', 'la saisie reste en brouillon');
});

test('quitter la sortie : ce qui reste part, puis la main est rendue', async () => {
  const { session, net, clock } = setup({ doc: saved(3) });
  await session.load();
  session.start();
  session.edit(rename);
  session.dispose();
  await clock.advance(0);
  assert.deepEqual(net.calls, ['acquire', 'save@3', 'release']);
  await clock.advance(60_000);
  assert.deepEqual(net.calls, ['acquire', 'save@3', 'release'], 'plus de renouvellement ni de relecture');
});

test('brouillon : proposé à l’ouverture, repris puis enregistré ; s’il est déjà enregistré, il est oublié', async () => {
  const draft: Draft = { doc: { ...saved(3), header: { ...saved(3).header, bateau: 'Gabian' } }, baseRev: 3, at: '2026-12-19T18:00:00Z', by: 'Moi' };
  const { session, net, clock, drafts } = setup({ doc: saved(3), draft });
  await session.load();
  assert.equal(session.getState().draftOffer?.at, draft.at);
  assert.equal(session.getState().doc?.header.bateau, '');
  await session.resumeDraft();
  await clock.advance(0);
  assert.equal(session.getState().draftOffer, null);
  assert.equal(net.server.doc?.header.bateau, 'Gabian');
  assert.equal(drafts.current, null);

  const again = setup({ doc: net.server.doc, draft });
  await again.session.load();
  assert.equal(again.session.getState().draftOffer, null, 'déjà enregistré tel quel');
  assert.equal(again.drafts.current, null);
});

test('brouillon d’un autre éditeur sur l’appareil : pas proposé', async () => {
  const draft: Draft = { doc: saved(3), baseRev: 3, at: '2026-12-19T18:00:00Z', by: 'Alice' };
  const { session } = setup({ doc: saved(2), draft });
  await session.load();
  assert.equal(session.getState().draftOffer, null);
});

test('la plongée affichée a disparu (version d’un autre chargée) : la modification va à la première', async () => {
  const { session } = setup({ doc: saved(3) });
  await session.load();
  session.editDive('d2', (d) => ({ ...d, label: 'Deuxième' }));
  assert.deepEqual(session.getState().doc?.dives.map((d) => d.label), ['Plongée 1', 'Deuxième']);
  session.editDive('disparue', (d) => ({ ...d, label: 'Première' }));
  assert.deepEqual(session.getState().doc?.dives.map((d) => d.label), ['Première', 'Deuxième']);
});
