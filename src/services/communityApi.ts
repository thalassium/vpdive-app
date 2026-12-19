/**
 * Agenda participatif et groupes de travail : client des routes du serveur
 * (server/communityRoutes.ts).
 */
import { appCall } from './appApi';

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

export interface WorkGroup {
  id: string;
  name: string;
  description: string;
  section: { token: string; name: string } | null;
  members: Person[];
  by: string;
  at: string;
}

export interface GroupInput {
  name: string;
  description: string;
  section: { token: string; name: string } | null;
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
  | { op: 'update'; id: string; group: GroupInput }
  | { op: 'delete' | 'join' | 'leave'; id: string }
  | { op: 'remove'; id: string; uct: string };

export const communityApi = {
  events: (from: string, to: string) =>
    appCall<{ events: ClubEvent[]; external: ExternalEvent[]; failed: string[] }>(`action=club_events&from=${from}&to=${to}`),
  event: (body: EventOp) => appCall<{ ok: true; event: ClubEvent | null }>('action=club_events', { method: 'POST', body }),
  groups: () => appCall<{ groups: WorkGroup[] }>('action=groups').then((r) => r.groups),
  group: (body: GroupOp) => appCall<{ groups: WorkGroup[] }>('action=groups', { method: 'POST', body }).then((r) => r.groups),
  feeds: () => appCall<{ feeds: FeedInfo[] }>('action=calendar_feeds').then((r) => r.feeds),
  addFeed: (name: string, url: string, color: string) =>
    appCall<{ feeds: FeedInfo[]; count: number }>('action=calendar_feeds', { method: 'POST', body: { op: 'add', name, url, color } }),
  removeFeed: (id: string) => appCall<{ feeds: FeedInfo[] }>('action=calendar_feeds', { method: 'POST', body: { op: 'remove', id } }).then((r) => r.feeds),
  icalToken: () => appCall<{ token: string }>('action=ical_link').then((r) => r.token),
  resetIcal: () => appCall<{ token: string }>('action=ical_link', { method: 'POST', body: { op: 'reset' } }).then((r) => r.token),
  myOutings: (from: string, to: string, items: OutingItem[]) => appCall<{ ok: true }>('action=my_outings', { method: 'POST', body: { from, to, items } }),
};

/** Adresse du flux « Mes événements » d'un membre. */
export const icalUrl = (token: string) => `${location.origin}/api/app?action=ical&t=${encodeURIComponent(token)}`;
