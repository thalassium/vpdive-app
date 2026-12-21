import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messaging } from './messaging';
import { vpdive } from './vpdive';

test('premier message : parti, même si la relecture de la liste échoue ; il n’est pas renvoyé', async () => {
  let started = 0;
  vpdive.messageStart = async () => {
    started++;
    return {} as never;
  };
  messaging.chats = async () => {
    throw new Error('réseau coupé');
  };
  const me = { uct: 'moi', name: 'Moi', picture: '' };
  const draft = messaging.draft({ uct: 'sock-1', name: 'Ami', picture: '' } as never, me);
  assert.equal(await messaging.send(draft.id, 'Salut', me), null);
  assert.equal(started, 1);
});
