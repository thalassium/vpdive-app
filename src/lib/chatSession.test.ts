import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatSession, type ChatPort } from './chatSession';
import { SessionExpiredError } from '../services/vpdive/transport';

type Conv = { id: string; title: string };
type Fil = { id: string; texts: string[] };

/** Une promesse qu'un test résout ou rejette quand il veut. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Messagerie en mémoire. Les envois et les lectures attendent qu'un test les
 * libère (`hold`), sinon ils répondent tout de suite.
 */
function memoryChat() {
  const fils = new Map<string, string[]>();
  const held: { kind: 'read' | 'send'; id: string; gate: ReturnType<typeof deferred<void>> }[] = [];
  let holding = false;
  /** Brouillon → vrai id ; null : VPDive ne la liste pas encore. */
  const created = new Map<string, string | null>();
  const failures = new Map<string, Error>();
  const gate = async (kind: 'read' | 'send', id: string) => {
    if (!holding) return;
    const g = deferred<void>();
    held.push({ kind, id, gate: g });
    await g.promise;
  };
  const port: ChatPort<Fil> = {
    async read(id) {
      await gate('read', id);
      return { id, texts: [...(fils.get(id) ?? [])] };
    },
    async send(id, text) {
      await gate('send', id);
      const failure = failures.get(id);
      if (failure) throw failure;
      const real = created.has(id) ? created.get(id)! : id;
      if (real === null) return null;
      fils.set(real, [...(fils.get(real) ?? []), text]);
      return { id: real };
    },
    isDraft: (id) => id.startsWith('new:'),
  };
  return {
    port,
    fils,
    created,
    failures,
    hold: () => (holding = true),
    /** Libère la plus ancienne requête retenue de ce genre et de cette conversation. */
    release(kind: 'read' | 'send', id: string) {
      const i = held.findIndex((h) => h.kind === kind && h.id === id);
      assert.ok(i >= 0, `aucune requête ${kind} ${id} en attente`);
      held.splice(i, 1)[0]!.gate.resolve();
    },
  };
}


test('envoi optimiste : le message attend dans la boîte d’envoi, puis rejoint le fil confirmé', async () => {
  const chat = memoryChat();
  chat.fils.set('a', ['bonjour']);
  const sent: (string | null)[] = [];
  const s = createChatSession<Conv, Fil>(chat.port, { onSent: (id) => sent.push(id) });
  assert.equal(await s.open({ id: 'a', title: 'Alice' }), true);
  assert.deepEqual(s.getState().thread?.texts, ['bonjour']);

  chat.hold();
  const done = s.send('ça va ?');
  assert.deepEqual(
    s.getState().outbox.map((o) => [o.text, o.status]),
    [['ça va ?', 'sending']],
  );
  assert.equal(s.getState().locked, false, 'une conversation existante accepte un second message');

  chat.release('send', 'a');
  await tick();
  chat.release('read', 'a');
  assert.equal(await done, true);
  assert.deepEqual(s.getState().thread?.texts, ['bonjour', 'ça va ?']);
  assert.deepEqual(s.getState().outbox, []);
  assert.deepEqual(sent, ['a']);
});

test('premier message d’une nouvelle conversation : Envoyer bloqué jusqu’au retour, puis l’id réel remplace le brouillon', async () => {
  const chat = memoryChat();
  chat.created.set('new:bob', 'b1');
  const s = createChatSession<Conv, Fil>(chat.port);
  await s.open({ id: 'new:bob', title: 'Bob' });

  chat.hold();
  const done = s.send('salut');
  assert.equal(s.getState().locked, true);
  assert.equal(await s.send('doublon'), false, 'un second message créerait une seconde conversation');
  assert.equal(s.getState().outbox.length, 1);

  chat.release('send', 'new:bob');
  await tick();
  assert.equal(s.getState().open?.id, 'b1');
  assert.equal(s.getState().locked, false);
  chat.release('read', 'b1');
  assert.equal(await done, true);
  assert.deepEqual(s.getState().thread?.texts, ['salut']);
  assert.deepEqual(s.getState().outbox, []);
});

test('VPDive ne liste pas encore la nouvelle conversation : elle se ferme et un avis dit que le message est parti', async () => {
  const chat = memoryChat();
  chat.created.set('new:bob', null);
  const sent: (string | null)[] = [];
  const s = createChatSession<Conv, Fil>(chat.port, { onSent: (id) => sent.push(id) });
  await s.open({ id: 'new:bob', title: 'Bob' });

  assert.equal(await s.send('salut'), true);
  const st = s.getState();
  assert.equal(st.open, null);
  assert.equal(st.thread, null);
  assert.deepEqual(st.outbox, []);
  assert.deepEqual(st.notice, { kind: 'sent' });
  assert.deepEqual(sent, [null]);

  await s.open({ id: 'a', title: 'Alice' });
  assert.equal(s.getState().notice, null, 'ouvrir une conversation retire l’avis');
});

test('changer de conversation pendant un envoi qui échoue : un avis nomme la conversation quittée', async () => {
  const chat = memoryChat();
  chat.failures.set('a', new Error('VPDive ne répond pas'));
  const s = createChatSession<Conv, Fil>(chat.port);
  await s.open({ id: 'a', title: 'Alice' });

  chat.hold();
  const done = s.send('rendez-vous à 9 h');
  const opening = s.open({ id: 'c', title: 'Claire' });
  chat.release('read', 'c');
  await opening;
  chat.release('send', 'a');
  assert.equal(await done, false);

  const st = s.getState();
  assert.equal(st.open?.id, 'c');
  assert.deepEqual(st.outbox, [], 'la boîte d’envoi de Claire ne reçoit pas le message d’Alice');
  assert.deepEqual(st.notice, { kind: 'failed', title: 'Alice', error: 'VPDive ne répond pas' });
});

test('un envoi échoué reste dans la boîte d’envoi, et un nouvel essai l’envoie', async () => {
  const chat = memoryChat();
  chat.failures.set('a', new Error('Hors ligne'));
  const s = createChatSession<Conv, Fil>(chat.port);
  await s.open({ id: 'a', title: 'Alice' });

  assert.equal(await s.send('photo du site'), false);
  const [failed] = s.getState().outbox;
  assert.deepEqual([failed?.status, failed?.error], ['failed', 'Hors ligne']);

  chat.failures.delete('a');
  assert.equal(await s.retry(failed!.id), true);
  assert.deepEqual(s.getState().outbox, []);
  assert.deepEqual(s.getState().thread?.texts, ['photo du site']);
});

test('une réponse lente de l’ancienne conversation n’écrase pas la nouvelle', async () => {
  const chat = memoryChat();
  chat.fils.set('a', ['ancien']);
  chat.fils.set('c', ['nouveau']);
  const s = createChatSession<Conv, Fil>(chat.port);
  chat.hold();
  const slow = s.open({ id: 'a', title: 'Alice' });
  const fast = s.open({ id: 'c', title: 'Claire' });
  chat.release('read', 'c');
  assert.equal(await fast, true);
  chat.release('read', 'a');
  assert.equal(await slow, false);
  assert.deepEqual(s.getState().thread, { id: 'c', texts: ['nouveau'] });
  assert.equal(s.getState().loading, false);
});

test('session perdue : l’échec n’est ni montré ni annoncé', async () => {
  const chat = memoryChat();
  const expired = new SessionExpiredError();
  chat.failures.set('a', expired);
  const s = createChatSession<Conv, Fil>(chat.port);
  await s.open({ id: 'a', title: 'Alice' });
  assert.equal(await s.send('x'), false);
  assert.equal(s.getState().notice, null);
  assert.equal(s.getState().error, null);
  // Reconnexion sans remontage : la conversation repart, le message en attente se renvoie.
  chat.failures.delete('a');
  assert.equal(s.getState().outbox[0]?.status, 'failed');
  assert.equal(await s.retry(s.getState().outbox[0]!.id), true);
  assert.equal(await s.send('y'), true);
  assert.equal(await s.reload(false), true);
});

test('modifier : après une session perdue puis retrouvée, l’écriture repart', async () => {
  const p = memoryProject();
  p.fils.set('g', [{ id: 'm0', text: 'a' }]);
  const s = createChatSession<Conv, unknown>(p.port);
  await s.open({ id: 'g', title: '' });
  p.fail(new SessionExpiredError());
  assert.equal(await s.edit('m0', 'b'), false);
  assert.equal(s.getState().error, null);
  p.fail(null);
  assert.equal(await s.edit('m0', 'c'), true);
});

/** Fil de projet en mémoire, comme communityApi : chaque écriture rend tout le fil. */
function memoryProject() {
  type Msg = { id: string; text: string };
  const fils = new Map<string, Msg[]>();
  let n = 0;
  let holding = false;
  const gates: ReturnType<typeof deferred<void>>[] = [];
  let failure: Error | null = null;
  const write = async (id: string, change: (list: Msg[]) => Msg[]) => {
    if (holding) {
      const g = deferred<void>();
      gates.push(g);
      await g.promise;
    }
    if (failure) throw failure;
    fils.set(id, change(fils.get(id) ?? []));
    return fils.get(id)!;
  };
  const port: ChatPort<Msg[]> = {
    read: async (id) => fils.get(id) ?? [],
    send: async (id, text) => ({ id, thread: await write(id, (l) => [...l, { id: `m${++n}`, text }]) }),
    edit: (id, messageId, text) => write(id, (l) => l.map((m) => (m.id === messageId ? { ...m, text } : m))),
    remove: (id, messageId) => write(id, (l) => l.filter((m) => m.id !== messageId)),
  };
  return {
    port,
    fils,
    hold: () => (holding = true),
    releaseAll() {
      holding = false;
      gates.splice(0).forEach((g) => g.resolve());
    },
    fail: (e: Error | null) => (failure = e),
  };
}

test('modifier et retirer (écritures pessimistes) : Envoyer bloqué jusqu’à la réponse, le fil rendu fait foi', async () => {
  const project = memoryProject();
  project.fils.set('g1', [{ id: 'm0', text: 'Qui vient samdi ?' }, { id: 'm1', text: 'Moi' }]);
  const s = createChatSession<Conv, { id: string; text: string }[]>(project.port);
  await s.open({ id: 'g1', title: '' });

  project.hold();
  const done = s.edit('m0', 'Qui vient samedi ?');
  assert.equal(s.getState().locked, true);
  assert.deepEqual(s.getState().outbox, []);
  project.releaseAll();
  assert.equal(await done, true);
  assert.equal(s.getState().locked, false);
  assert.deepEqual(
    s.getState().thread?.map((m) => m.text),
    ['Qui vient samedi ?', 'Moi'],
  );
  assert.equal(await s.edit('m0', '   '), false, 'pas de message vide');

  assert.equal(await s.remove('m0'), true);
  assert.deepEqual(
    s.getState().thread?.map((m) => m.text),
    ['Moi'],
  );
});

test('modifier : un refus laisse le fil intact et donne l’erreur', async () => {
  const project = memoryProject();
  project.fils.set('g1', [{ id: 'm0', text: 'Bonjour' }]);
  const s = createChatSession<Conv, { id: string; text: string }[]>(project.port);
  await s.open({ id: 'g1', title: '' });
  project.fail(new Error('Seul son auteur modifie un message.'));
  assert.equal(await s.edit('m0', 'Piraté'), false);
  const st = s.getState();
  assert.deepEqual(st.thread, [{ id: 'm0', text: 'Bonjour' }]);
  assert.deepEqual(st.outbox, []);
  assert.equal(st.locked, false);
  assert.equal((st.error as Error).message, 'Seul son auteur modifie un message.');
});

test('relecture : la discrète (minuterie) tait ses échecs, celle demandée les montre', async () => {
  const chat = memoryChat();
  chat.fils.set('a', ['un']);
  const s = createChatSession<Conv, Fil>(chat.port);
  await s.open({ id: 'a', title: 'Alice' });
  chat.fils.set('a', ['un', 'deux']);
  assert.equal(await s.reload(true), true);
  assert.deepEqual(s.getState().thread?.texts, ['un', 'deux']);

  const read = chat.port.read;
  chat.port.read = () => Promise.reject(new Error('Réseau'));
  assert.equal(await s.reload(true), false);
  assert.equal(s.getState().error, null);
  assert.equal(await s.reload(), false);
  assert.equal((s.getState().error as Error).message, 'Réseau');
  chat.port.read = read;
  assert.equal(await s.reload(), true);
  assert.equal(s.getState().error, null);
});
