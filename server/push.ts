/**
 * Notifications web (Web Push) : abonnements par appareil et envoi.
 *
 * Clés VAPID dans l'environnement (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT) ;
 * sans elles, les notifications sont coupées (pushService() rend null).
 */
import { sendNotification, WebPushError } from 'web-push';

/** Un appareil abonné, tel que le navigateur le donne (PushSubscription.toJSON()). */
export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Un appareil gardé par le serveur : l'abonnement et sa date. */
export type SavedSub = PushSub & { at: string };

/** Envoi d'une notification à un appareil ; rejette avec `statusCode` quand le service la refuse. */
export type SendPush = (sub: PushSub, payload: string) => Promise<void>;

export interface PushService {
  publicKey: string;
  send: SendPush;
}

/** Ce que reçoit le service worker (public/sw.js). */
export interface PushPayload {
  title: string;
  body: string;
  /** Groupe du message : ouvert au tap, relu tout de suite par l'appli ouverte. */
  group: string;
}

const MAX_DEVICES = 10;

export function pushService(env = process.env): PushService | null {
  const publicKey = env.VAPID_PUBLIC_KEY;
  const privateKey = env.VAPID_PRIVATE_KEY;
  const subject = env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return null;
  return {
    publicKey,
    send: async (sub, payload) => {
      // Un message de groupe ne vaut plus rien après une journée ; 5 s au plus par appareil.
      await sendNotification(sub, payload, { vapidDetails: { subject, publicKey, privateKey }, TTL: 86_400, urgency: 'high', timeout: 5000 });
    },
  };
}

const b64url = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && /^[A-Za-z0-9_-]+=*$/.test(v);

// Le serveur POSTe vers l'adresse donnée : seulement les services de notification des navigateurs.
const PUSH_HOST = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;

const pushUrl = (s: string) => {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && PUSH_HOST.test(u.hostname);
  } catch {
    return false;
  }
};

/** Un abonnement venu du navigateur : adresse https d'un service de notification connu et clés. */
export function validSub(v: unknown): PushSub | null {
  const o = (v && typeof v === 'object' ? v : {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof o.endpoint !== 'string' || o.endpoint.length > 1000 || !pushUrl(o.endpoint)) return null;
  if (!b64url(o.keys?.p256dh, 200) || !b64url(o.keys?.auth, 100)) return null;
  return { endpoint: o.endpoint, keys: { p256dh: o.keys.p256dh, auth: o.keys.auth } };
}

/** Ajoute (ou rafraîchit) un appareil ; les plus anciens partent au-delà de dix. */
export function addSub(list: SavedSub[] | null, sub: PushSub, now = new Date()): SavedSub[] {
  const others = (list ?? []).filter((s) => s.endpoint !== sub.endpoint);
  return [...others, { ...sub, at: now.toISOString() }].slice(-MAX_DEVICES);
}

export const removeSubs = (list: SavedSub[] | null, endpoints: string[]): SavedSub[] => (list ?? []).filter((s) => !endpoints.includes(s.endpoint));

/** Le service ne connaît plus cet appareil (désinstallé, permission retirée) : à oublier. */
export const isGone = (e: unknown) => {
  const status = e instanceof WebPushError ? e.statusCode : (e as { statusCode?: unknown } | null)?.statusCode;
  return status === 404 || status === 410;
};
