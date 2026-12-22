import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gabianGroups, inboxPort, mergeInbox, type ThreadApi } from './inbox';
import { createChatSession, type ChatPort } from './chatSession';
import type { ChatSummary, ChatThread } from './vpdiveChat';
import type { GroupSummary, ThreadMessage } from '../services/communityApi';

const group = (id: string, name: string, at: string, last: string | null, unread = 0): GroupSummary => ({
  id,
  unread,
  name,
  members: [{ uct: 'paul', name: 'Paul' }],
  at,
  last: last ? { by: { uct: 'zoe', name: 'Zoé' }, text: `dernier de ${name}`, at: last } : null,
});
const chat = (id: string, last: string | null, updatedAt = '2026-01-01T00:00:00Z'): ChatSummary => ({
  id,
  kind: 'direct',
  title: id,
  members: [],
  last: last ? { id: `m-${id}`, from: 'x', text: 'salut', at: last } : null,
  unread: false,
  updatedAt,
});

test('boîte de réception : les groupes Gabian en haut, les conversations VPDive dessous, chacun trié par dernière activité', () => {
  const r = mergeInbox(
    [
      group('posidonie', 'Posidonie', '2026-11-01T10:00:00Z', '2026-12-18T09:00:00Z'),
      group('neuf', 'Tout neuf', '2026-12-19T08:00:00Z', null),
      group('bureau', 'Bureau', '2026-10-01T10:00:00Z', '2026-12-20T07:30:00Z'),
    ],
    [chat('alice', '2026-12-01T12:00:00Z'), chat('bob', '2026-12-19T12:00:00Z'), chat('carla', null, '2026-12-10T12:00:00Z')],
  );
  assert.deepEqual(
    r.groups.map((g) => g.title),
    ['Bureau', 'Tout neuf', 'Posidonie'],
  );
  assert.deepEqual(
    r.chats.map((c) => c.id),
    ['bob', 'carla', 'alice'],
  );
});

test('boîte de réception : un groupe se lit comme une conversation de groupe (auteur et texte du dernier message, membres)', () => {
  const [g] = mergeInbox([group('posidonie', 'Posidonie', '2026-11-01T10:00:00Z', '2026-12-18T09:00:00Z')], []).groups;
  assert.equal(g!.kind, 'group');
  assert.equal(g!.last?.from, 'zoe');
  assert.equal(g!.last?.text, 'dernier de Posidonie');
  assert.equal(g!.last?.at, '2026-12-18T09:00:00Z');
  assert.deepEqual(g!.members.map((m) => m.name), ['Paul']);
  assert.notEqual(g!.id, 'posidonie', 'un id à part : il ne croise pas celui d’une conversation VPDive');
});

/** L'API des fils en mémoire ; `fail` fait échouer le prochain envoi. */
function memoryThreads() {
  const fils = new Map<string, ThreadMessage[]>();
  let n = 0;
  let fail: Error | null = null;
  /** Marque de lecture : le dernier message lu de chaque fil. */
  const lu = new Map<string, string | undefined>();
  const api: ThreadApi = {
    thread: async (id, read) => {
      if (read) lu.set(id, fils.get(id)?.at(-1)?.id);
      return [...(fils.get(id) ?? [])];
    },
    post: async (id, text) => {
      if (fail) {
        const e = fail;
        fail = null;
        throw e;
      }
      fils.set(id, [...(fils.get(id) ?? []), { id: `m${++n}`, by: { uct: 'paul', name: 'Paul' }, at: '2026-12-20T10:00:00Z', text }]);
      return [...fils.get(id)!];
    },
    edit: async (id, message, text) => {
      fils.set(id, (fils.get(id) ?? []).map((m) => (m.id === message ? { ...m, text, edited: true as const } : m)));
      return [...fils.get(id)!];
    },
    unpost: async (id, message) => {
      fils.set(id, (fils.get(id) ?? []).filter((m) => m.id !== message));
      return [...fils.get(id)!];
    },
  };
  return { api, fils, lu, failNext: (e: Error) => (fail = e) };
}

const posidonie = group('posidonie', 'Posidonie', '2026-11-01T10:00:00Z', null);

test('groupe ouvert : envoi optimiste (boîte d’envoi, puis le fil), échec gardé avec Réessayer, suppression, modification', async () => {
  const mem = memoryThreads();
  mem.fils.set('posidonie', [{ id: 'z1', by: { uct: 'zoe', name: 'Zoé' }, at: '2026-12-19T10:00:00Z', text: 'Samedi ?' }]);
  const s = createChatSession<ChatSummary, ChatThread>(gabianGroups(mem.api, () => posidonie));
  const { groups } = mergeInbox([posidonie], []);
  assert.equal(await s.open(groups[0]!), true);
  const t = s.getState().thread!;
  assert.equal(t.title, 'Posidonie');
  assert.deepEqual(t.messages.map((m) => [m.from, m.text]), [['zoe', 'Samedi ?']]);
  assert.ok(t.members.some((m) => m.uct === 'zoe' && m.name === 'Zoé'), 'l’auteur est nommé même s’il a quitté le groupe');

  const sending = s.send('Partant');
  assert.deepEqual(s.getState().outbox.map((o) => [o.text, o.status]), [['Partant', 'sending']]);
  assert.equal(s.getState().locked, false, 'on peut écrire la suite');
  assert.equal(await sending, true);
  assert.deepEqual(s.getState().outbox, []);
  assert.deepEqual(s.getState().thread!.messages.map((m) => m.text), ['Samedi ?', 'Partant']);

  mem.failNext(new Error('Réseau coupé'));
  assert.equal(await s.send('Je prends le bateau'), false);
  const [failed] = s.getState().outbox;
  assert.equal(failed!.status, 'failed');
  assert.equal(await s.retry(failed!.id), true);
  assert.deepEqual(s.getState().thread!.messages.map((m) => m.text), ['Samedi ?', 'Partant', 'Je prends le bateau']);

  assert.equal(await s.remove('z1'), true);
  assert.deepEqual(s.getState().thread!.messages.map((m) => m.text), ['Partant', 'Je prends le bateau']);

  const partant = s.getState().thread!.messages[0]!;
  assert.equal(partant.edited, undefined);
  assert.equal(await s.edit(partant.id, 'Partante'), true);
  assert.deepEqual(s.getState().thread!.messages.map((m) => [m.text, m.edited]), [['Partante', true], ['Je prends le bateau', undefined]]);
});

test('un port pour toute la Messagerie : un groupe Gabian va au fil du projet, une conversation à VPDive', async () => {
  const mem = memoryThreads();
  const vpdive: ChatPort<ChatThread> = {
    read: async (id) => ({ ...chat(id, null), messages: [], canRespond: true }),
    send: async (id) => ({ id }),
  };
  const port = inboxPort(gabianGroups(mem.api, () => posidonie), vpdive);
  const id = mergeInbox([posidonie], []).groups[0]!.id;
  await port.send(id, 'Bonjour le groupe');
  assert.deepEqual(mem.fils.get('posidonie')!.map((m) => m.text), ['Bonjour le groupe']);
  assert.equal((await port.read('alice')).id, 'alice');
  assert.equal(port.isDraft!(id), false);
});

test('boîte de réception : un groupe non lu porte son nombre de messages non lus', () => {
  const groups = [group('posidonie', 'Posidonie', '2026-11-01T10:00:00Z', '2026-12-18T09:00:00Z', 3), group('bureau', 'Bureau', '2026-10-01T10:00:00Z', '2026-12-20T07:30:00Z')];
  const [bureau, posidonie] = mergeInbox(groups, []).groups;
  assert.equal(posidonie!.unread, true);
  assert.equal(posidonie!.unreadCount, 3);
  assert.equal(bureau!.unread, false);
});

test('groupe ouvert : l’ouvrir, puis le relire pendant qu’il est ouvert, le marque lu jusqu’au dernier message', async () => {
  const mem = memoryThreads();
  mem.fils.set('posidonie', [{ id: 'z1', by: { uct: 'zoe', name: 'Zoé' }, at: '2026-12-19T10:00:00Z', text: 'Samedi ?' }]);
  const s = createChatSession<ChatSummary, ChatThread>(gabianGroups(mem.api, () => posidonie));
  await s.open(mergeInbox([posidonie], []).groups[0]!);
  assert.equal(mem.lu.get('posidonie'), 'z1');
  mem.fils.set('posidonie', [...mem.fils.get('posidonie')!, { id: 'z2', by: { uct: 'zoe', name: 'Zoé' }, at: '2026-12-19T11:00:00Z', text: 'Ou dimanche' }]);
  await s.reload(true);
  assert.equal(mem.lu.get('posidonie'), 'z2');
});
