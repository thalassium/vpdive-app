// Service worker de Gabian : seulement les notifications des groupes (pas de cache, pas
// d'interception des requêtes). Inscrit quand un membre active les notifications (src/lib/push.ts).

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Message illisible : une notification générique plutôt que rien.
  }
  const title = data.title || 'Gabian';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      // Un groupe, une notification : la suivante remplace la précédente.
      tag: data.group ? `group-${data.group}` : undefined,
      renotify: !!data.group,
      data: { group: data.group || null },
    }),
  );
});

// Un tap ouvre le groupe dans la Messagerie : dans un onglet déjà ouvert s'il y en a un.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const group = event.notification.data && event.notification.data.group;
  const url = new URL(group ? `/?group=${encodeURIComponent(group)}#messages` : '/#messages', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const tab = tabs.find((c) => new URL(c.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        tab.postMessage({ openGroup: group });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
