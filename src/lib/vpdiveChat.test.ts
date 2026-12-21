import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText, mergeConversations, nextPage, oldestShown, parseConversations, parseThread, reachesCutoff, unreadCount, type ChatSummary } from './vpdiveChat';

const pic = (p: string) => (p ? `https://x${p}` : '');
const ME = { uct: 'me-uct', name: 'Moi', picture: '' };

test('htmlToText : retours à la ligne, balises et entités', () => {
  assert.equal(htmlToText('Bonjour&nbsp;!<br>Rendez-vous &agrave; 9 h &amp; pas plus<br/>'), 'Bonjour !\nRendez-vous à 9 h & pas plus');
  assert.equal(htmlToText('<p>A</p><p>B</p>'), 'A\nB');
  assert.equal(htmlToText('l&#39;eau &#x26; le vent'), 'l\'eau & le vent');
  assert.equal(htmlToText('a &#x110000; b &#99999999999;'), 'a &#x110000; b &#99999999999;');
  // Descriptions de sortie : fins de bloc → retour à la ligne, pas plus d'une ligne vide.
  assert.equal(htmlToText('<div>Départ 8 h</div><ul><li>Lampe</li><li>Ordinateur</li></ul><br><br><br>Fin&nbsp;&ndash; merci'), 'Départ 8 h\nLampe\nOrdinateur\n\nFin – merci');
  assert.equal(htmlToText(''), '');
});

const item = (token: string, socket: string, name: string, extra: Record<string, unknown> = {}) => ({
  token, socket, mode: 'discussion', messages_count: 3, name, avatar: '/files/a.jpg', preview: 'Salut', time: '07 déc.', timestamp: 1760000000, read: true, from_me: false, ...extra,
});

test('parseConversations : l’autre personne (socket), non lu, plus récente d’abord', () => {
  const body = {
    success: true,
    data: {
      items: [
        item('conv-1', 'sock-alice', 'Alice MARTIN', { preview: 'Salut<br>ça va ?', timestamp: 1753110735 }),
        item('conv-2', 'sock-bob', 'Bob MARTIN', { read: false, from_me: true }),
        { token: 'sans-socket' },
      ],
      next_page: null,
    },
  };
  const list = parseConversations(body, ME, pic);
  assert.deepEqual(list.map((c) => c.id), ['conv-2', 'conv-1']);
  assert.equal(list[0]!.title, 'Bob MARTIN');
  assert.equal(list[0]!.unread, true);
  assert.equal(list[0]!.last!.from, 'me-uct');
  assert.equal(list[1]!.members[0]!.uct, 'sock-alice');
  assert.equal(list[1]!.members[0]!.picture, 'https://x/files/a.jpg');
  assert.equal(list[1]!.last!.from, 'sock-alice');
  assert.equal(list[1]!.last!.text, 'Salut\nça va ?');
  assert.equal(list[1]!.last!.at, new Date(1753110735 * 1000).toISOString());
});

test('parseThread : messages du plus ancien au plus récent, les miens repérés par own, supprimés retirés', () => {
  const body = {
    success: true,
    data: {
      view: 'discussion',
      token: 'conv-1',
      title: 'Alice MARTIN',
      avatar: '/files/a.jpg',
      socket: 'sock-alice',
      can_respond: true,
      is_close: false,
      items: [
        { kind: 'message', token: 'm2', own: false, text: 'Réponse', timestamp: 200, deleted: false, files: [] },
        { kind: 'message', token: 'm1', own: true, text: 'Question', timestamp: 100, deleted: false, files: [] },
        { kind: 'message', token: 'm3', own: false, text: '', timestamp: 300, deleted: false, files: [{}, {}] },
        { kind: 'message', token: 'm4', own: false, text: 'effacé', timestamp: 400, deleted: true, files: [] },
        { kind: 'separator', token: 'day', timestamp: 50 },
      ],
    },
  };
  const t = parseThread(body, ME, pic);
  assert.equal(t.id, 'conv-1');
  assert.equal(t.title, 'Alice MARTIN');
  assert.deepEqual(t.messages.map((m) => [m.id, m.from, m.text]), [
    ['m1', 'me-uct', 'Question'],
    ['m2', 'sock-alice', 'Réponse'],
    ['m3', 'sock-alice', '📎 2 pièces jointes'],
  ]);
  assert.equal(t.canRespond, true);
  assert.equal(parseThread({ data: { ...body.data, is_close: true } }, ME, pic).canRespond, false);
});

test('unreadCount : les conversations à deux seulement (les groupes ne sont pas listés)', () => {
  assert.equal(unreadCount({ success: true, data: { messages: 2, groups: 1 } }), 2);
  assert.equal(unreadCount({ data: { messages: '4' } }), 4);
  assert.equal(unreadCount({ data: { groups: 5 } }), 0);
  assert.equal(unreadCount(null), 0);
});

const conv = (id: string, updatedAt: string, unread = false): ChatSummary => ({
  id, kind: 'direct', title: id, members: [], last: null, unread, updatedAt,
});

test('pagination : numéro de la page suivante', () => {
  assert.equal(nextPage({ data: { items: [], next_page: 1 } }), 1);
  assert.equal(nextPage({ data: { items: [], next_page: '2' } }), 2);
  assert.equal(nextPage({ data: { items: [], next_page: null } }), null);
  assert.equal(nextPage({ data: { next_page: 0 } }), null);
  assert.equal(nextPage(null), null);
});

test('pagination : limite au 1er janvier de l’année précédente, pages fusionnées', () => {
  const cutoff = oldestShown(new Date(2026, 9, 9));
  assert.equal(cutoff, new Date(2025, 0, 1).toISOString());
  const p1 = [conv('a', '2026-10-01T10:00:00.000Z', true), conv('b', '2026-03-01T10:00:00.000Z')];
  const p2 = [conv('b', '2026-03-01T10:00:00.000Z'), conv('c', '2025-02-01T10:00:00.000Z'), conv('d', '2024-12-31T10:00:00.000Z')];
  assert.equal(reachesCutoff(p1, cutoff), false);
  assert.equal(reachesCutoff(p2, cutoff), true);
  assert.deepEqual(mergeConversations([p1, p2], cutoff).map((c) => c.id), ['a', 'b', 'c']);
  // La version la plus récente d'une conversation l'emporte (rafraîchissement de la première page).
  const fresh = [conv('c', '2026-10-09T08:00:00.000Z', true)];
  assert.deepEqual(mergeConversations([fresh, p1, p2], cutoff).map((c) => [c.id, c.unread]), [['c', true], ['a', true], ['b', false]]);
  // Sans date lisible : gardée.
  assert.equal(mergeConversations([[conv('x', '')]], cutoff).length, 1);
});

test('htmlToText : entités des descriptions de sorties VPDive', () => {
  assert.equal(htmlToText('Port &middot; 8 h &rarr; Moyades'), 'Port · 8 h → Moyades');
});
