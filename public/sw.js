// Service worker de Gabian : seulement les notifications des groupes (pas de cache, pas
// d'interception des requêtes). Inscrit quand un membre active les notifications (src/lib/push.ts).

// Safari retire le droit de notifier à qui reçoit un message sans rien afficher : on ne se tait que là où c'est permis (Chrome et ses cousins ; « CriOS », sur iPhone, n'en est pas).
// shortcut: Firefox notifie encore quand Gabian est au premier plan, à revoir si un membre le signale.
const MAY_STAY_QUIET = /Chrome\//.test(self.navigator.userAgent);

/** Les fenêtres Gabian ouvertes sur cet appareil, visibles ou non. */
const gabianWindows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

// Une nouvelle version prend la main tout de suite, sans attendre que Gabian soit fermé partout.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Message illisible : une notification générique plutôt que rien.
  }
  const title = data.title || 'Gabian';
  event.waitUntil(
    (async () => {
      let windows = [];
      try {
        windows = await gabianWindows();
        // L'appli relit ses non-lus tout de suite (src/lib/push.ts) : les pastilles montent sans attendre la minute.
        if (data.group) windows.forEach((w) => w.postMessage({ messageInGroup: data.group }));
      } catch {
        // Fenêtres illisibles : la notification s'affiche, comme si Gabian était fermé.
      }
      // Gabian sous les yeux : les pastilles suffisent, pas de notification (sans groupe, rien ne monte : on affiche).
      if (MAY_STAY_QUIET && data.group && windows.some((w) => w.focused && w.visibilityState === 'visible')) return;
      await self.registration.showNotification(title, {
        body: data.body || '',
        icon: '/icon-192.png',
        // Petite icône (barre d'état Android) : la silhouette seule, Android ne garde que la transparence.
        badge: '/notification-badge.png',
        // Un groupe, une notification : la suivante remplace la précédente.
        tag: data.group ? `group-${data.group}` : undefined,
        renotify: !!data.group,
        data: { group: data.group || null },
      });
    })(),
  );
});

// Un tap ouvre le groupe dans la Messagerie : dans une fenêtre déjà ouverte s'il y en a une.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const group = event.notification.data && event.notification.data.group;
  const url = new URL(group ? `/?group=${encodeURIComponent(group)}#messages` : '/#messages', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const [open] = await gabianWindows();
      if (open) {
        await open.focus();
        open.postMessage({ openGroup: group });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
