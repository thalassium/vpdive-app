/**
 * Notifications des groupes sur cet appareil (Web Push) : le service worker public/sw.js
 * les affiche, le serveur de l'appli garde l'abonnement (server/push.ts).
 */
import { appCall } from '../services/appApi';

/** Pourquoi l'interrupteur ne peut pas s'activer ici ; null s'il le peut. */
export type PushBlocker = 'unsupported' | 'home-screen' | 'denied' | 'off-server';

const hasPush = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** iPhone et iPad : les notifications web n'existent que pour une appli ajoutée à l'écran d'accueil. */
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export function pushBlocker(): PushBlocker | null {
  if (isIos() && !standalone()) return 'home-screen';
  if (!hasPush()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return null;
}

/** L'abonnement de cet appareil, s'il existe (sans rien demander à l'utilisateur). */
async function current(): Promise<PushSubscription | null> {
  if (!hasPush()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export const isSubscribed = async () => !!(await current());

/** Clé publique VAPID (base64 url) → octets, comme l'attend pushManager.subscribe. */
function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const raw = atob((base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Active les notifications sur cet appareil ; rend la raison si ce n'est pas possible. */
export async function enablePush(): Promise<PushBlocker | null> {
  const blocked = pushBlocker();
  if (blocked) return blocked;
  const { publicKey } = await appCall<{ publicKey: string | null }>('action=push');
  if (!publicKey) return 'off-server';
  if ((await Notification.requestPermission()) !== 'granted') return 'denied';
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  await appCall('action=push', { method: 'POST', body: { op: 'subscribe', subscription: sub.toJSON() } });
  return null;
}

/**
 * Un message vient d'arriver dans un groupe (signalé par le service worker, notification affichée ou non) :
 * `then` reçoit l'id du groupe, tant que Gabian est à l'écran. Rend de quoi arrêter d'écouter.
 */
export function onMessageInGroup(then: (groupId: string) => void): () => void {
  const onMessage = (e: MessageEvent) => {
    const id = (e.data as { messageInGroup?: unknown } | null)?.messageInGroup;
    // Caché : la relecture du retour au premier plan s'en charge.
    if (typeof id === 'string' && !document.hidden) then(id);
  };
  navigator.serviceWorker?.addEventListener('message', onMessage);
  return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
}

/** Coupe les notifications de cet appareil (interrupteur, déconnexion). Ne rejette jamais. */
export async function disablePush(): Promise<void> {
  try {
    const sub = await current();
    if (!sub) return;
    await Promise.allSettled([appCall('action=push', { method: 'POST', body: { op: 'unsubscribe', endpoint: sub.endpoint } }), sub.unsubscribe()]);
  } catch {
    // Rien d'autre à faire : l'abonnement sera oublié par le serveur au premier refus du service.
  }
}
