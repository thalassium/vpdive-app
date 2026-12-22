import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const ORIGIN = 'https://gabian.test';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

interface Shown {
  title: string;
  body: string;
  badge: string;
  icon: string;
  tag?: string;
  renotify: boolean;
  data: { group: string | null };
}

/** Le vrai service worker (public/sw.js), dans un faux appareil : ses fenêtres Gabian et son navigateur. */
function device({
  windows = [],
  userAgent = ANDROID,
  windowsFail = false,
}: { windows?: { visible: boolean; focused: boolean }[]; userAgent?: string; /** Le navigateur ne rend pas la liste des fenêtres. */ windowsFail?: boolean } = {}) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const shown: Shown[] = [];
  const opened: string[] = [];
  let tookOver = false;
  const tabs = windows.map((w) => ({
    url: `${ORIGIN}/#agenda`,
    visibilityState: w.visible ? 'visible' : 'hidden',
    focused: w.focused,
    received: [] as unknown[],
    wasFocused: false,
    postMessage(m: unknown) {
      // Copie : un objet du service worker vient d'un autre contexte que le test.
      this.received.push(structuredClone(m));
    },
    async focus() {
      this.wasFocused = true;
    },
  }));
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => void (handlers[type] = fn),
    skipWaiting: async () => void (tookOver = true),
    location: { origin: ORIGIN },
    navigator: { userAgent },
    registration: { showNotification: async (title: string, o: Omit<Shown, 'title'>) => void shown.push(structuredClone({ title, ...o })) },
    clients: {
      matchAll: async () => {
        if (windowsFail) throw new Error('fenêtres illisibles');
        return tabs;
      },
      openWindow: async (url: string) => void opened.push(url),
    },
  };
  runInNewContext(readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'), { self, URL });
  /** Envoie un événement au service worker et attend ce qu'il a demandé d'attendre. */
  const fire = async (type: string, event: object) => {
    const waits: Promise<unknown>[] = [];
    const handler = handlers[type];
    assert.ok(handler, `le service worker n’écoute pas « ${type} »`);
    handler({ ...event, waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits);
  };
  return {
    shown,
    opened,
    tabs,
    install: async () => (await fire('install', {}), tookOver),
    /** `undefined` : un message qui n'est pas du JSON. */
    push: (payload: unknown) =>
      fire('push', {
        data: {
          json: () => {
            if (payload === undefined) throw new SyntaxError('illisible');
            return payload;
          },
        },
      }),
    tap: (group: string | null) => fire('notificationclick', { notification: { close() {}, data: { group } } }),
  };
}

const MESSAGE = { title: 'Bureau', body: 'Zoé : on se voit jeudi ?', group: 'g1' };

test('Gabian fermé : la notification s’affiche, avec la silhouette du gabian en petite icône', async () => {
  const d = device();
  await d.push(MESSAGE);
  assert.equal(d.shown.length, 1);
  assert.deepEqual(d.shown[0], { title: 'Bureau', body: 'Zoé : on se voit jeudi ?', icon: '/icon-192.png', badge: '/notification-badge.png', tag: 'group-g1', renotify: true, data: { group: 'g1' } });
});

test('Gabian au premier plan : pas de notification, la fenêtre est prévenue du groupe', async () => {
  const d = device({ windows: [{ visible: true, focused: true }] });
  await d.push(MESSAGE);
  assert.deepEqual(d.shown, []);
  assert.deepEqual(d.tabs[0]?.received, [{ messageInGroup: 'g1' }]);
});

test('Gabian ouvert mais caché, ou sans la main : la notification s’affiche et la fenêtre est prévenue', async () => {
  for (const w of [{ visible: false, focused: false }, { visible: true, focused: false }]) {
    const d = device({ windows: [w] });
    await d.push(MESSAGE);
    assert.equal(d.shown.length, 1, JSON.stringify(w));
    assert.deepEqual(d.tabs[0]?.received, [{ messageInGroup: 'g1' }]);
  }
});

test('iPhone, Gabian au premier plan : la notification s’affiche quand même (Safari retire sinon le droit de notifier), la fenêtre est prévenue', async () => {
  const d = device({ windows: [{ visible: true, focused: true }], userAgent: IPHONE });
  await d.push(MESSAGE);
  assert.equal(d.shown.length, 1);
  assert.deepEqual(d.tabs[0]?.received, [{ messageInGroup: 'g1' }]);
});

test('message illisible : une notification générique plutôt que rien', async () => {
  const d = device();
  await d.push(undefined);
  assert.deepEqual(
    d.shown.map((n) => [n.title, n.body, n.tag]),
    [['Gabian', '', undefined]],
  );
});

test('tap sur la notification : le groupe s’ouvre dans la fenêtre déjà ouverte, sinon dans une nouvelle', async () => {
  const open = device({ windows: [{ visible: false, focused: false }] });
  await open.tap('g1');
  assert.equal(open.tabs[0]?.wasFocused, true);
  assert.deepEqual(open.tabs[0]?.received, [{ openGroup: 'g1' }]);
  assert.deepEqual(open.opened, []);

  const closed = device();
  await closed.tap('g 1');
  assert.deepEqual(closed.opened, [`${ORIGIN}/?group=g%201#messages`]);
});

test('une nouvelle version du service worker prend la main sans attendre la fermeture de Gabian', async () => {
  const d = device();
  assert.equal(await d.install(), true);
});

test('fenêtres illisibles : la notification s’affiche quand même', async () => {
  const d = device({ windowsFail: true });
  await d.push(MESSAGE);
  assert.equal(d.shown.length, 1);
});

test('message illisible, Gabian au premier plan : la notification générique s’affiche (rien à montrer dans l’appli)', async () => {
  const d = device({ windows: [{ visible: true, focused: true }] });
  await d.push(undefined);
  assert.equal(d.shown.length, 1);
  assert.deepEqual(d.tabs[0]?.received, []);
});
