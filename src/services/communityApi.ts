/**
 * Agenda participatif et groupes de travail : client des routes du serveur
 * (server/communityRoutes.ts).
 */
import { appCall } from './appApi';
import type { ThemeId } from '../lib/themes';
import type { ChatPort } from '../lib/chatSession';

export interface Person {
  uct: string;
  name: string;
}

export type EventStatus = 'pending' | 'approved' | 'refused';

/** Un événement proposé par un membre ou un admin (hors sorties VPDive). */
export interface ClubEvent {
  id: string;
  title: string;
  /** Journée entière : AAAA-MM-JJ ; sinon ISO. */
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  description: string;
  groupId: string | null;
  status: EventStatus;
  by: Person;
  at: string;
  reviewedBy?: string;
  reviewNote?: string;
  participants: Person[];
}

export interface EventInput {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  description: string;
  groupId: string | null;
}

/** Un événement lu dans un agenda importé (Google Agenda…). */
export interface ExternalEvent {
  id: string;
  feed: string;
  feedName: string;
  color: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  description: string;
}

/** Un projet (groupe de travail) d'un thème. */
export interface WorkGroup {
  id: string;
  name: string;
  description: string;
  themeId?: ThemeId | null;
  members: Person[];
  by: string;
  byUct?: string;
  at: string;
}

export interface GroupInput {
  name: string;
  description: string;
  themeId: ThemeId;
}

/** Un thème : la version de son visuel (null sans visuel), le nom choisi (null : celui de l'appli). */
export interface ThemeInfo {
  id: ThemeId;
  cover: string | null;
  name: string | null;
}

export interface ThreadMessage {
  id: string;
  by: Person;
  at: string;
  text: string;
}

/** Un groupe de la Messagerie (projet dont on est membre) et son dernier message, raccourci. */
export interface GroupSummary {
  id: string;
  name: string;
  members: Person[];
  at: string;
  last: { by: Person; text: string; at: string } | null;
  /** Messages des autres après la marque de lecture de l'appelant (gardée par le serveur). */
  unread: number;
  /** Groupe de discussion créé dans la Messagerie (privé), pas un projet d'Engagement. */
  chat?: true;
  byUct?: string;
  /** Mis en sourdine par l'appelant : il n'en reçoit pas les notifications. */
  muted?: true;
}

export interface FeedInfo {
  id: string;
  name: string;
  color: string;
  host: string;
  by: string;
  at: string;
}

export interface OutingItem {
  token: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
}

type EventOp =
  | { op: 'propose'; event: EventInput }
  | { op: 'edit'; id: string; event: EventInput }
  | { op: 'review'; id: string; approve: boolean; note?: string }
  | { op: 'delete' | 'join' | 'leave'; id: string };

type GroupOp =
  | { op: 'create'; group: GroupInput }
  | { op: 'update'; id: string; group: GroupInput | { name: string } }
  | { op: 'delete' | 'join' | 'leave'; id: string }
  | { op: 'remove'; id: string; uct: string }
  | { op: 'add'; id: string; member: Person };

export const communityApi = {
  events: (from: string, to: string) =>
    appCall<{ events: ClubEvent[]; external: ExternalEvent[]; failed: string[] }>(`action=club_events&from=${from}&to=${to}`),
  event: (body: EventOp) => appCall<{ ok: true; event: ClubEvent | null }>('action=club_events', { method: 'POST', body }),
  groups: () => appCall<{ groups: WorkGroup[] }>('action=groups').then((r) => r.groups),
  myGroups: () => appCall<{ groups: GroupSummary[] }>('action=my_groups').then((r) => r.groups),
  group: (body: GroupOp) => appCall<{ groups: WorkGroup[] }>('action=groups', { method: 'POST', body }).then((r) => r.groups),
  themes: () => appCall<{ themes: ThemeInfo[] }>('action=themes').then((r) => r.themes),
  /** Super-admins : visuel d'un thème (data URL), null pour le retirer. */
  setThemeCover: (id: ThemeId, image: string | null) =>
    appCall<{ themes: ThemeInfo[] }>('action=themes&op=cover', { method: 'POST', body: { id, image } }).then((r) => r.themes),
  /** Sourdine d'un groupe : ses notifications coupées pour moi seul. */
  mute: (id: string, muted: boolean) => appCall('action=push', { method: 'POST', body: { op: 'mute', id, muted } }),
  /** Groupe de discussion de la Messagerie, avec les personnes choisies ; rend son id. */
  createChat: (name: string, members: Person[]) =>
    appCall<{ id: string }>('action=groups', { method: 'POST', body: { op: 'create_chat', name, members } }).then((r) => r.id),
  createGroup: (group: GroupInput) => appCall<{ groups: WorkGroup[]; id: string }>('action=groups', { method: 'POST', body: { op: 'create', group } }),
  /** Super-admins : nom d'un thème ; vide, il reprend celui de l'appli. */
  renameTheme: (id: ThemeId, name: string) => appCall<{ themes: ThemeInfo[] }>('action=themes', { method: 'POST', body: { op: 'rename', id, name } }).then((r) => r.themes),
  cover: (theme: ThemeId, version: string) => appCall<{ image: string }>(`action=cover&theme=${theme}&v=${encodeURIComponent(version)}`).then((r) => r.image),
  /** read : le fil est marqué lu pour moi (réservé aux membres du groupe). */
  thread: (id: string, read = false) =>
    appCall<{ messages: ThreadMessage[] }>(`action=thread&id=${encodeURIComponent(id)}${read ? '&read=1' : ''}`).then((r) => r.messages),
  post: (id: string, text: string) => appCall<{ messages: ThreadMessage[] }>('action=thread', { method: 'POST', body: { op: 'post', id, text } }).then((r) => r.messages),
  unpost: (id: string, message: string) =>
    appCall<{ messages: ThreadMessage[] }>('action=thread', { method: 'POST', body: { op: 'delete', id, message } }).then((r) => r.messages),
  feeds: () => appCall<{ feeds: FeedInfo[] }>('action=calendar_feeds').then((r) => r.feeds),
  addFeed: (name: string, url: string, color: string) =>
    appCall<{ feeds: FeedInfo[]; count: number }>('action=calendar_feeds', { method: 'POST', body: { op: 'add', name, url, color } }),
  removeFeed: (id: string) => appCall<{ feeds: FeedInfo[] }>('action=calendar_feeds', { method: 'POST', body: { op: 'remove', id } }).then((r) => r.feeds),
  icalToken: () => appCall<{ token: string }>('action=ical_link').then((r) => r.token),
  resetIcal: () => appCall<{ token: string }>('action=ical_link', { method: 'POST', body: { op: 'reset' } }).then((r) => r.token),
  myOutings: (from: string, to: string, items: OutingItem[]) => appCall<{ ok: true }>('action=my_outings', { method: 'POST', body: { from, to, items } }),
};

/**
 * Le fil d'un projet derrière le port de la conversation ouverte (lib/chatSession) : chaque écriture rend tout le fil.
 * Un membre qui le lit le marque lu (comme dans la Messagerie) ; un non-membre le lit seulement.
 */
export const projectThread = (member: boolean): ChatPort<ThreadMessage[]> => ({
  read: (id) => communityApi.thread(id, member),
  send: async (id, text) => ({ id, thread: await communityApi.post(id, text) }),
  remove: communityApi.unpost,
});

/** Adresse du flux « Mes événements » d'un membre. */
export const icalUrl = (token: string) => `${location.origin}/api/app?action=ical&t=${encodeURIComponent(token)}`;
