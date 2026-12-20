import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgeUnread, createGroupInbox, GROUPS_FRESH_MS, type GroupsPort } from './groupInbox';
import type { GroupSummary } from '../services/communityApi';

const group = (id: string, unread = 0, extra: Partial<GroupSummary> = {}): GroupSummary => ({
  id,
  name: id,
  members: [],
  at: '2026-12-01T10:00:00.000Z',
  last: null,
  unread,
  ...extra,
});

/** Un serveur en mémoire : la liste qu'il rend, ses appels, et une sourdine qui peut échouer. */
function fakeServer(initial: GroupSummary[]) {
  let list = initial;
  const calls = { myGroups: 0, mute: [] as [string, boolean][] };
  let muteFails = false;
  let hold: Promise<void> | null = null;
  const port: GroupsPort = {
    async myGroups() {
      calls.myGroups++;
      const snapshot = list;
      if (hold) await hold;
      return snapshot;
    },
    async mute(id, on) {
      calls.mute.push([id, on]);
      if (muteFails) throw new Error('refusé');
    },
  };
  return {
    port,
    calls,
    setList: (l: GroupSummary[]) => void (list = l),
    failMute: () => void (muteFails = true),
    /** La prochaine relecture attend que le test la libère. */
    holdNext() {
      let release!: () => void;
      hold = new Promise((r) => (release = r));
      return () => {
        hold = null;
        release();
      };
    },
  };
}

test('un fil lu fait baisser le total de la pastille, sans relire le serveur', async () => {
  const s = fakeServer([group('a', 3), group('b', 2)]);
  const inbox = createGroupInbox(s.port);
  await inbox.refresh();
  assert.equal(badgeUnread(inbox.getState().groups), 5);
  inbox.markRead('a');
  assert.equal(badgeUnread(inbox.getState().groups), 2);
  assert.equal(s.calls.myGroups, 1);
});

test('un fil lu dans Engagement pendant une relecture reste lu quand la relecture arrive', async () => {
  const s = fakeServer([group('a', 3)]);
  const inbox = createGroupInbox(s.port);
  await inbox.refresh();
  const release = s.holdNext();
  const pending = inbox.refresh({ force: true });
  inbox.markRead('a');
  release();
  await pending;
  assert.equal(inbox.getState().groups![0]!.unread, 0);
});

test('le groupe ouvert reste lu quand la liste est relue ; refermé, il reprend les non-lus du serveur', async () => {
  const s = fakeServer([group('a', 0)]);
  const inbox = createGroupInbox(s.port);
  await inbox.refresh();
  inbox.setOpen('a');
  s.setList([group('a', 4)]);
  await inbox.refresh({ force: true });
  assert.equal(inbox.getState().groups![0]!.unread, 0);
  inbox.setOpen(null);
  await inbox.refresh({ force: true });
  assert.equal(inbox.getState().groups![0]!.unread, 4);
});

test('un groupe en sourdine garde son compteur mais ne compte pas dans la pastille', async () => {
  const s = fakeServer([group('a', 3, { muted: true }), group('b', 2)]);
  const inbox = createGroupInbox(s.port);
  await inbox.refresh();
  assert.equal(inbox.getState().groups![0]!.unread, 3);
  assert.equal(badgeUnread(inbox.getState().groups), 2);
});

test('la sourdine se voit tout de suite et revient en arrière si le serveur refuse', async () => {
  const s = fakeServer([group('a', 1)]);
  const inbox = createGroupInbox(s.port);
  await inbox.refresh();
  await inbox.setMuted('a', true);
  assert.equal(inbox.getState().groups![0]!.muted, true);
  assert.deepEqual(s.calls.mute, [['a', true]]);

  s.failMute();
  const off = inbox.setMuted('a', false);
  assert.equal(inbox.getState().groups![0]!.muted, undefined, 'levée tout de suite');
  await assert.rejects(off);
  assert.equal(inbox.getState().groups![0]!.muted, true, 'remise après le refus');
});

test('un groupe inconnu (ajouté à l’instant) est relu une fois avant d’être ouvert ; introuvable, rien', async () => {
  const s = fakeServer([group('a')]);
  const inbox = createGroupInbox(s.port);
  await inbox.refresh();
  s.setList([group('a'), group('nouveau')]);
  assert.equal((await inbox.find('nouveau'))?.id, 'nouveau');
  assert.equal(s.calls.myGroups, 2);
  assert.equal(await inbox.find('parti'), undefined);
  assert.equal(s.calls.myGroups, 3, 'une seule relecture de plus');
  assert.equal((await inbox.find('a'))?.id, 'a');
  assert.equal(s.calls.myGroups, 3, 'connu : pas de relecture');
});

test('relue au plus une fois par minute, et une seule demande à la fois', async () => {
  let t = 0;
  const s = fakeServer([group('a')]);
  const inbox = createGroupInbox(s.port, () => t);
  await Promise.all([inbox.refresh(), inbox.refresh()]);
  assert.equal(s.calls.myGroups, 1);
  t = GROUPS_FRESH_MS - 1;
  await inbox.refresh();
  assert.equal(s.calls.myGroups, 1);
  t = GROUPS_FRESH_MS;
  await inbox.refresh();
  assert.equal(s.calls.myGroups, 2);
});

test('la déconnexion vide la liste, et une relecture partie avant ne la remplit pas', async () => {
  const s = fakeServer([group('a', 2)]);
  const inbox = createGroupInbox(s.port);
  await inbox.refresh();
  const release = s.holdNext();
  const pending = inbox.refresh({ force: true });
  inbox.reset();
  release();
  await pending;
  assert.deepEqual(inbox.getState(), { groups: null, error: null });
});
