import { test } from 'node:test';
import assert from 'node:assert/strict';

// Session déjà gardée sur l'appareil, lue par auth.ts à son chargement : d'où l'import dynamique plus bas.
const stored = new Map([['vpdive_session', JSON.stringify({ token: 'jwt', traceability: 'uct', expiresAt: Date.now() + 3_600_000 })]]);
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) },
});
const sent: { url: string; init: RequestInit }[] = [];
let answer = () => new Response(JSON.stringify({ message: '', registration: { inWaitingList: false } }), { status: 200 });
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), init: init ?? {} });
  return answer();
};
const { register } = await import('./calendar');
const { VpDiveError } = await import('./transport');

test('inscription : le formulaire envoyé est celui de l’appli web VPDive (prestation, matériel loué, tailles)', async () => {
  sent.length = 0;
  const res = await register({
    eventToken: 'evt',
    roleKey: 'diver',
    tariffToken: 'tar',
    people: 2,
    comment: 'Nitrox',
    materials: { 12: 1, 13: 0 },
    choices: { '14_3': 2 },
  });
  assert.deepEqual(res, { message: 'Inscription enregistrée sur VPDive.', waitingList: false });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.url, '/api/vpdive/calendar/registration');
  assert.equal(sent[0]!.init.method, 'POST');
  const body = sent[0]!.init.body;
  assert.ok(body instanceof FormData);
  const p = 'front_calendarbundle_calendar_prestation';
  assert.deepEqual(
    [...body.entries()],
    [
      ['_method', 'POST'],
      [`${p}[action]`, 'or'],
      [`${p}[calendar]`, 'evt'],
      [`${p}[user]`, ''],
      [`${p}[people]`, '2'],
      [`${p}[comment]`, 'Nitrox'],
      [`${p}[tariff_plan]`, 'tar'],
      [`${p}[prestation_12]`, '1'],
      [`${p}[choice_14_3]`, '2'],
    ],
  );
});

test('inscription : un rôle autre que « diver » est proposé ; 200 en liste d’attente ; 409 dit « déjà inscrit »', async () => {
  sent.length = 0;
  answer = () => new Response(JSON.stringify({ registration: { inWaitingList: true } }), { status: 200 });
  const res = await register({ eventToken: 'evt', roleKey: 'gp', tariffToken: null, people: 1, comment: '', materials: {}, choices: {} });
  assert.deepEqual(res, { message: 'Vous êtes sur liste d’attente.', waitingList: true });
  const body = sent[0]!.init.body as FormData;
  assert.equal(body.get('front_calendarbundle_calendar_prestation[role_suggestion]'), 'gp');
  assert.equal(body.get('front_calendarbundle_calendar_prestation[tariff_plan]'), '');

  answer = () => new Response(JSON.stringify({ message: 'Already registered' }), { status: 409 });
  await assert.rejects(
    register({ eventToken: 'evt', roleKey: null, tariffToken: null, people: 1, comment: '', materials: {}, choices: {} }),
    (e: unknown) => e instanceof VpDiveError && e.status === 409 && e.message === 'Vous êtes déjà inscrit à cette sortie.',
  );
});
