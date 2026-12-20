/**
 * Événements de l'appli (proposés par les membres, lus dans les agendas
 * importés) mis à la forme des sorties VPDive, pour que l'agenda les montre
 * de la même façon.
 */
import type { CalendarEvent } from '../services/vpdive';
import type { ClubEvent, ExternalEvent, OutingItem, WorkGroup } from '../services/communityApi';
import { themeOf } from './themes';

/** Couleur des événements du club : le turquoise de la gorgone. */
const CLUB_COLOR = '#0c8aa3';

export const CLUB_PREFIX = 'club:';
export const EXTERNAL_PREFIX = 'ext:';

/** Une journée entière (AAAA-MM-JJ) lue en heure locale, comme les sorties VPDive. */
const local = (s: string, allDay: boolean) => (allDay && /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);

const base = (token: string, title: string, start: string, end: string, allDay: boolean, location: string, color: string, kind: string) => ({
  token,
  title,
  start: local(start, allDay),
  end: local(end, allDay),
  allDay,
  location,
  domain: null,
  activity: null,
  type: kind ? { token: '', name: kind } : null,
  color,
  textColor: '#ffffff',
  registrationOpen: false,
  registeredCount: 0,
  maxParticipants: null,
  availableSpots: null,
  hasWaitingList: false,
  waitingListCount: 0,
  onWaitingList: false,
  cancelled: false,
});

export function clubToCalendar(e: ClubEvent, meUct: string, groups: WorkGroup[]): CalendarEvent {
  const group = e.groupId ? groups.find((g) => g.id === e.groupId) : undefined;
  return {
    // Une action d'un projet prend la couleur de son thème.
    ...base(`${CLUB_PREFIX}${e.id}`, e.title, e.start, e.end, e.allDay, e.location, group?.themeId ? themeOf(group.themeId).color : CLUB_COLOR, group?.name ?? 'Club'),
    registered: e.status === 'approved' && e.participants.some((p) => p.uct === meUct),
    registeredCount: e.participants.length,
    source: 'club',
    ...(e.status !== 'approved' ? { pending: e.status } : {}),
  };
}

export function externalToCalendar(e: ExternalEvent): CalendarEvent {
  return { ...base(`${EXTERNAL_PREFIX}${e.id}`, e.title, e.start, e.end, e.allDay, e.location, e.color, e.feedName), registered: false, source: 'external' };
}

const ymdLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const abs = (s: string, allDay: boolean) => (allDay ? ymdLocal(new Date(s)) : new Date(s).toISOString());

/** Sorties VPDive où le membre est inscrit, pour son flux d'abonnement. */
export function outingItems(events: CalendarEvent[]): OutingItem[] {
  return events
    .filter((e) => !e.source && e.registered && !e.cancelled)
    // Heures VPDive sans fuseau = heure de Paris : envoyées en UTC au serveur.
    .map((e) => ({ token: e.token, title: e.title, start: abs(e.start, e.allDay), end: abs(e.end || e.start, e.allDay), allDay: e.allDay, location: e.location }));
}

/** Plongée (sortie VPDive) ou événement (club, action d'un projet, agenda importé). */
export type AgendaFamily = 'dive' | 'event';
export const familyOf = (e: CalendarEvent): AgendaFamily => (e.source ? 'event' : 'dive');
