/**
 * Agenda participatif, thèmes et projets (onglet Engagement).
 *
 *  - Thèmes : liste fixe (THEME_IDS), noms et couleurs côté appli (src/lib/themes.ts),
 *    nom et visuel changés par un super-admin. On n'y adhère pas : les membres d'un thème sont
 *    ceux de ses projets.
 *  - Projets (WorkGroup) : créés par tout membre dans un thème, avec un fil de discussion. Une action d'un projet est un événement du club (groupId),
 *    proposée par un membre du projet et validée par un admin.
 *
 *  - Événements du club : tout membre en propose, un admin les valide (ceux d'un
 *    admin sont validés d'office). Chacun peut s'y inscrire (« je participe »).
 *  - Agendas importés : adresses iCal (Google Agenda…) ajoutées par un admin,
 *    lues par le serveur et gardées un quart d'heure.
 *  - Flux « Mes événements » : adresse .ics personnelle et secrète, à laquelle
 *    le membre s'abonne dans son agenda (Google, iPhone…).
 *
 * Ce fichier ne contient que des fonctions pures (testées dans community.test.ts) ;
 * le serveur (handler.ts) s'occupe du stockage et des droits d'accès.
 */
import type { FeedEvent, IcsEvent } from './ical.js';

export interface Person {
  uct: string;
  name: string;
}

export type EventStatus = 'pending' | 'approved' | 'refused';

export interface ClubEvent {
  id: string;
  title: string;
  /** Journée entière : AAAA-MM-JJ ; sinon ISO (UTC). */
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  description: string;
  /** Groupe de travail organisateur. */
  groupId: string | null;
  status: EventStatus;
  by: Person;
  at: string;
  /** Admin qui a validé ou refusé, et son mot (refus). */
  reviewedBy?: string;
  reviewNote?: string;
  participants: Person[];
}

export type EventsDoc = Record<string, ClubEvent>;

export interface WorkGroup {
  id: string;
  name: string;
  description: string;
  /** Thème du projet ; null pour les groupes d'avant les thèmes, à ranger par un admin. */
  themeId?: string | null;
  members: Person[];
  by: string;
  /** Créateur : il modifie et supprime son projet, comme les admins. */
  byUct?: string;
  at: string;
  /**
   * Groupe de discussion créé dans la Messagerie : privé (ses seuls membres le voient
   * et le lisent, avec les admins), on n'y entre que si un membre vous ajoute, absent d'Engagement.
   */
  chat?: true;
}

export const THEME_IDS = ['sciences', 'explo', 'vie', 'logistique', 'com'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const validTheme = (v: unknown): v is ThemeId => typeof v === 'string' && (THEME_IDS as readonly string[]).includes(v);

/** Visuel de chaque thème : date de son dépôt, qui sert de version pour le cache. */
export type ThemeCoversDoc = Partial<Record<ThemeId, string>>;

/** Noms choisis par un super-admin ; à défaut, ceux de l'appli. */
export type ThemeNamesDoc = Partial<Record<ThemeId, string>>;

export interface ThreadMessage {
  id: string;
  by: Person;
  at: string;
  text: string;
  /** Modifié par son auteur après l'envoi. */
  edited?: true;
}

export type GroupsDoc = Record<string, WorkGroup>;

export interface CalendarFeed {
  id: string;
  name: string;
  /** Adresse iCal secrète : jamais montrée aux membres. */
  url: string;
  color: string;
  by: string;
  at: string;
}

/** Une sortie VPDive où le membre est inscrit, gardée pour son flux d'abonnement. */
export interface OutingSnapshot {
  token: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
}

export class InvalidInput extends Error {}
/** Refus de droits, levé sous verrou (l'appartenance au projet se vérifie sur le document relu). */
export class Forbidden extends Error {}

const MAX_EVENTS = 2000;
/** Projets et groupes de discussion ensemble. */
const MAX_GROUPS = 300;
const MAX_FEEDS = 10;
/** Les événements passés depuis plus de deux ans sont retirés à l'écriture suivante. */
const KEEP_PAST_MS = 730 * 86_400_000;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const UCT = /^[\w-]{20,80}$/;
const ID = /^[\w-]{6,40}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+$/g, '').trim().slice(0, max) : '');
const line = (v: unknown, max: number) => text(v, max).replace(/\s+/g, ' ');

export function newId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

/** Jeton secret d'un flux d'abonnement (256 bits). */
export function newSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

export const validId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
export const validUct = (v: unknown): v is string => typeof v === 'string' && UCT.test(v);

/** Début et fin (ms) d'un événement. */
function span(e: Pick<ClubEvent, 'start' | 'end' | 'allDay'>): [number, number] {
  const a = Date.parse(e.allDay ? `${e.start}T00:00:00Z` : e.start);
  const b = Date.parse(e.allDay ? `${e.end}T23:59:59Z` : e.end);
  return [a, Math.max(a, b)];
}

/** Les champs d'un événement proposé ou modifié, vérifiés. */
export function eventFields(body: unknown): Pick<ClubEvent, 'title' | 'start' | 'end' | 'allDay' | 'location' | 'description' | 'groupId'> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const title = line(b.title, 120);
  if (!title) throw new InvalidInput('Donnez un titre à l’événement.');
  const allDay = b.allDay === true;
  const start = typeof b.start === 'string' ? b.start : '';
  const end = typeof b.end === 'string' && b.end ? b.end : start;
  if (allDay) {
    if (!YMD.test(start) || !YMD.test(end)) throw new InvalidInput('Date illisible.');
    if (end < start) throw new InvalidInput('La fin est avant le début.');
  } else {
    const a = Date.parse(start);
    const z = Date.parse(end);
    if (!Number.isFinite(a) || !Number.isFinite(z)) throw new InvalidInput('Date illisible.');
    if (z < a) throw new InvalidInput('La fin est avant le début.');
    if (z - a > 31 * 86_400_000) throw new InvalidInput('Un événement dure au plus un mois.');
  }
  const groupId = b.groupId === null || b.groupId === undefined || b.groupId === '' ? null : b.groupId;
  if (groupId !== null && !validId(groupId)) throw new InvalidInput('Groupe inconnu.');
  return {
    title,
    start: allDay ? start : new Date(start).toISOString(),
    end: allDay ? end : new Date(end).toISOString(),
    allDay,
    location: line(b.location, 200),
    description: text(b.description, 2000),
    groupId,
  };
}

/** Retire les événements finis depuis plus de deux ans, et refuse d'en garder trop. */
export function pruneEvents(doc: EventsDoc, now = Date.now()): EventsDoc {
  const kept = Object.values(doc).filter((e) => span(e)[1] > now - KEEP_PAST_MS);
  if (kept.length > MAX_EVENTS) throw new InvalidInput('Trop d’événements enregistrés.');
  return Object.fromEntries(kept.map((e) => [e.id, e]));
}

export function proposeEvent(doc: EventsDoc | null, fields: ReturnType<typeof eventFields>, by: Person, admin: boolean, now = new Date()): { doc: EventsDoc; event: ClubEvent } {
  const event: ClubEvent = {
    id: newId(),
    ...fields,
    status: admin ? 'approved' : 'pending',
    by,
    at: now.toISOString(),
    ...(admin ? { reviewedBy: by.name } : {}),
    // L'auteur participe à ce qu'il propose.
    participants: [by],
  };
  return { doc: pruneEvents({ ...(doc ?? {}), [event.id]: event }, now.getTime()), event };
}

function need(doc: EventsDoc | null, id: unknown): ClubEvent {
  const e = validId(id) ? doc?.[id] : undefined;
  if (!e) throw new InvalidInput('Cet événement n’existe plus.');
  return e;
}

/** Modifier : l'auteur tant que l'événement attend sa validation (ou a été refusé), un admin toujours. */
export function editEvent(doc: EventsDoc | null, id: unknown, fields: ReturnType<typeof eventFields>, who: Person, admin: boolean): EventsDoc {
  const e = need(doc, id);
  const author = e.by.uct === who.uct;
  if (!admin && !(author && e.status !== 'approved')) throw new InvalidInput('Seul un admin modifie un événement validé.');
  // Un refus corrigé par son auteur repart en validation.
  const status = admin ? e.status : 'pending';
  return { ...doc, [e.id]: { ...e, ...fields, status, ...(status === 'pending' ? { reviewNote: undefined, reviewedBy: undefined } : {}) } };
}

export function reviewEvent(doc: EventsDoc | null, id: unknown, approve: boolean, note: unknown, admin: Person): EventsDoc {
  const e = need(doc, id);
  const reviewNote = approve ? undefined : line(note, 300) || undefined;
  return { ...doc, [e.id]: { ...e, status: approve ? 'approved' : 'refused', reviewedBy: admin.name, reviewNote } };
}

export function deleteEvent(doc: EventsDoc | null, id: unknown, who: Person, admin: boolean): EventsDoc {
  const e = need(doc, id);
  if (!admin && e.by.uct !== who.uct) throw new InvalidInput('Seuls son auteur et les admins suppriment un événement.');
  const next = { ...doc };
  delete next[e.id];
  return next;
}

export function joinEvent(doc: EventsDoc | null, id: unknown, who: Person, join: boolean): EventsDoc {
  const e = need(doc, id);
  if (join && e.status !== 'approved') throw new InvalidInput('Cet événement n’est pas encore validé.');
  const others = e.participants.filter((p) => p.uct !== who.uct);
  return { ...doc, [e.id]: { ...e, participants: join ? [...others, who] : others } };
}

/**
 * Ce qu'un membre voit dans la période : tout ce qui est validé ou en attente
 * (ce qui se prépare au club est visible de tous), et ses propres refusés ;
 * un admin voit aussi ce qui attend une validation, quelle que soit la date.
 */
export function visibleEvents(doc: EventsDoc | null, from: Date, to: Date, who: Person, admin: boolean): ClubEvent[] {
  const lo = from.getTime();
  const hi = to.getTime();
  return Object.values(doc ?? {})
    .filter((e) => {
      if (admin && e.status === 'pending') return true;
      if (e.status === 'refused' && e.by.uct !== who.uct) return false;
      const [a, b] = span(e);
      return b >= lo && a < hi;
    })
    .sort((a, b) => span(a)[0] - span(b)[0]);
}

// ── Groupes de travail ──────────────────────────────────────────

export function groupFields(body: unknown): Pick<WorkGroup, 'name' | 'description' | 'themeId'> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = line(b.name, 80);
  if (!name) throw new InvalidInput('Donnez un nom au projet.');
  if (!validTheme(b.themeId)) throw new InvalidInput('Choisissez un thème.');
  return { name, description: text(b.description, 2000), themeId: b.themeId };
}

export function createGroup(doc: GroupsDoc | null, fields: ReturnType<typeof groupFields>, by: Person, now = new Date()): { doc: GroupsDoc; group: WorkGroup } {
  if (Object.keys(doc ?? {}).length >= MAX_GROUPS) throw new InvalidInput('Trop de groupes.');
  const group: WorkGroup = { id: newId(), ...fields, members: [by], by: by.name, byUct: by.uct, at: now.toISOString() };
  return { doc: { ...(doc ?? {}), [group.id]: group }, group };
}

/** Nom d'un groupe de discussion (ni thème ni description). */
export function chatFields(body: unknown): Pick<WorkGroup, 'name'> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = line(b.name, 80);
  if (!name) throw new InvalidInput('Donnez un nom au groupe.');
  return { name };
}

/** Un membre crée un groupe de discussion avec les personnes choisies, sans validation. */
export function createChat(doc: GroupsDoc | null, name: unknown, members: unknown, by: Person, known: Record<string, { name: string }> = {}, now = new Date()): { doc: GroupsDoc; group: WorkGroup } {
  const r = createGroup(doc, { ...chatFields({ name }), description: '', themeId: null }, by, now);
  let next: GroupsDoc = { ...r.doc, [r.group.id]: { ...r.group, chat: true } };
  for (const p of Array.isArray(members) ? members.slice(0, 50) : []) next = addMember(next, r.group.id, p, by, false, known);
  return { doc: next, group: next[r.group.id]! };
}

/** Qui peut lire le fil : tous pour un projet ; ses membres et les admins pour un groupe de discussion. */
export const canRead = (g: WorkGroup | undefined, uct: string, admin: boolean) => !g?.chat || admin || isMember(g, uct);

export function needGroup(doc: GroupsDoc | null, id: unknown): WorkGroup {
  const g = validId(id) ? doc?.[id] : undefined;
  if (!g) throw new InvalidInput('Ce projet n’existe plus.');
  return g;
}

/** Modifier, supprimer, changer le visuel : son créateur ou un admin. */
export function canManage(g: WorkGroup, who: Person, admin: boolean): boolean {
  return admin || (!!g.byUct && g.byUct === who.uct);
}

export const isMember = (g: WorkGroup | undefined, uct: string) => !!g?.members.some((m) => m.uct === uct);

export function updateGroup(doc: GroupsDoc | null, id: unknown, body: unknown): GroupsDoc {
  const g = needGroup(doc, id);
  return { ...doc, [g.id]: { ...g, ...(g.chat ? chatFields(body) : groupFields(body)) } };
}

export function deleteGroup(doc: GroupsDoc | null, id: unknown): GroupsDoc {
  const g = needGroup(doc, id);
  const next = { ...doc };
  delete next[g.id];
  return next;
}

export function joinGroup(doc: GroupsDoc | null, id: unknown, who: Person, join: boolean): GroupsDoc {
  const g = needGroup(doc, id);
  if (join && g.chat && !isMember(g, who.uct)) throw new Forbidden('Un membre du groupe doit vous y ajouter.');
  const others = g.members.filter((p) => p.uct !== who.uct);
  return { ...doc, [g.id]: { ...g, members: join ? [...others, who] : others } };
}

/** Un membre du projet (ou un admin) y ajoute quelqu'un, sans validation. */
export function addMember(doc: GroupsDoc | null, id: unknown, person: unknown, by: Person, admin: boolean, known: Record<string, { name: string }> = {}): GroupsDoc {
  const g = needGroup(doc, id);
  if (!admin && !isMember(g, by.uct)) throw new Forbidden('Rejoignez le projet pour y ajouter quelqu’un.');
  const p = (person && typeof person === 'object' ? person : {}) as Record<string, unknown>;
  if (!validUct(p.uct)) throw new InvalidInput('Membre inconnu.');
  // Le nom VPDive de qui a déjà ouvert l'appli prime ; seul celui des autres vient de qui l'ajoute.
  const name = line(Object.hasOwn(known, p.uct) ? known[p.uct]!.name : '', 120) || line(p.name, 120);
  if (!name) throw new InvalidInput('Membre inconnu.');
  if (isMember(g, p.uct)) return doc!;
  return { ...doc, [g.id]: { ...g, members: [...g.members, { uct: p.uct, name }] } };
}

/** Un admin retire un membre du projet. */
export function removeMember(doc: GroupsDoc | null, id: unknown, uct: unknown): GroupsDoc {
  const g = needGroup(doc, id);
  if (!validUct(uct)) throw new InvalidInput('Membre inconnu.');
  return { ...doc, [g.id]: { ...g, members: g.members.filter((p) => p.uct !== uct) } };
}

// ── Thèmes ──────────────────────────────────────────────────────

/** Les thèmes dans l'ordre de THEME_IDS : version de leur visuel, nom choisi (null : celui de l'appli). */
export const themesView = (covers: ThemeCoversDoc | null, names: ThemeNamesDoc | null) => THEME_IDS.map((id) => ({ id, cover: covers?.[id] ?? null, name: names?.[id] ?? null }));

/** Renommer un thème ; un nom vide rend celui de l'appli. */
export function renameTheme(doc: ThemeNamesDoc | null, id: unknown, name: unknown): ThemeNamesDoc {
  if (!validTheme(id)) throw new InvalidInput('Thème inconnu.');
  const n = line(name, 40);
  const next = { ...doc };
  if (n) next[id] = n;
  else delete next[id];
  return next;
}

// ── Visuel d'un thème ───────────────────────────────────────────

/** Image réduite par l'appli : JPEG, WebP ou PNG en data URL, 400 000 caractères au plus (~300 Ko). */
export const MAX_COVER = 400_000;
export function coverImage(v: unknown): string {
  if (typeof v !== 'string' || !/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/]+=*$/.test(v)) throw new InvalidInput('Image illisible.');
  if (v.length > MAX_COVER) throw new InvalidInput('Image trop lourde.');
  return v;
}

// ── Fil de discussion d'un projet ───────────────────────────────

const MAX_MESSAGES = 200;

export function postMessage(list: ThreadMessage[] | null, body: unknown, by: Person, now = new Date()): ThreadMessage[] {
  const t = text(body, 2000);
  if (!t) throw new InvalidInput('Message vide.');
  return [...(list ?? []), { id: newId(), by, at: now.toISOString(), text: t }].slice(-MAX_MESSAGES);
}

export function deleteMessage(list: ThreadMessage[] | null, id: unknown, who: Person, admin: boolean): ThreadMessage[] {
  const m = (list ?? []).find((x) => x.id === id);
  if (!m) throw new InvalidInput('Ce message n’existe plus.');
  if (!admin && m.by.uct !== who.uct) throw new InvalidInput('Seuls son auteur et les admins suppriment un message.');
  return (list ?? []).filter((x) => x.id !== id);
}

/** L'auteur corrige son message : il garde sa place et sa date (ni non-lu ni notification), marqué « modifié ». */
export function editMessage(list: ThreadMessage[] | null, id: unknown, body: unknown, who: Person): ThreadMessage[] {
  const m = (list ?? []).find((x) => x.id === id);
  if (!m) throw new InvalidInput('Ce message n’existe plus.');
  if (m.by.uct !== who.uct) throw new Forbidden('Seul son auteur modifie un message.');
  const t = text(body, 2000);
  if (!t) throw new InvalidInput('Message vide.');
  return (list ?? []).map((x) => (x === m ? { ...m, text: t, edited: true } : x));
}

/** Un groupe dans la liste de la Messagerie : son nom et son dernier message raccourci. */
export interface GroupSummary {
  id: string;
  name: string;
  members: Person[];
  /** Création du groupe : son activité tant qu'il n'a pas de message. */
  at: string;
  last: { by: Person; text: string; at: string } | null;
  /** Messages des autres arrivés après la marque de lecture de l'appelant. */
  unread: number;
  /** Groupe de discussion (pas un projet). */
  chat?: true;
  /** Créateur : il renomme et supprime le groupe, comme les admins. */
  byUct?: string;
  /** L'appelant l'a mis en sourdine : pas de notification. */
  muted?: true;
}

const SHORT = 120;

/** Dernier message lu d'un groupe, par membre : son id, et son heure si le message a été supprimé depuis. */
export interface ReadMark {
  id: string;
  at: string;
}
export type ReadMarks = Record<string, ReadMark>;

export const markOf = (thread: ThreadMessage[] | null): ReadMark | null => {
  const m = thread?.at(-1);
  return m ? { id: m.id, at: m.at } : null;
};

/** Sans marque (groupe jamais ouvert), tous les messages des autres comptent. */
export function unreadCount(thread: ThreadMessage[] | null, uct: string, mark: ReadMark | undefined): number {
  const list = thread ?? [];
  let from = 0;
  if (mark) {
    const i = list.findIndex((m) => m.id === mark.id);
    from = i >= 0 ? i + 1 : list.findIndex((m) => m.at > mark.at);
    if (from < 0) from = list.length;
  }
  return list.slice(from).filter((m) => m.by.uct !== uct).length;
}

/** Pose la marque d'un groupe ; ne garde que les groupes dont le membre fait encore partie. */
export function setMark(marks: ReadMarks | null, groupId: string, mark: ReadMark, groups: GroupsDoc | null, uct: string): ReadMarks {
  const kept = Object.entries(marks ?? {}).filter(([id]) => id !== groupId && isMember(groups?.[id], uct));
  return Object.fromEntries([...kept, [groupId, mark]]);
}

export function groupSummary(g: WorkGroup, thread: ThreadMessage[] | null, uct: string, mark: ReadMark | undefined): GroupSummary {
  const m = thread?.at(-1);
  const flat = m ? m.text.replace(/\s+/g, ' ') : '';
  return {
    id: g.id,
    name: g.name,
    members: g.members,
    at: g.at,
    last: m ? { by: m.by, text: flat.length > SHORT ? `${flat.slice(0, SHORT - 1)}…` : flat, at: m.at } : null,
    unread: unreadCount(thread, uct, mark),
    ...(g.chat ? { chat: true as const } : {}),
    ...(g.byUct ? { byUct: g.byUct } : {}),
  };
}

// ── Agendas importés ────────────────────────────────────────────

/**
 * Adresse d'agenda acceptée : https (ou webcal, lu en https), nom d'hôte public.
 * Le serveur ira la lire : pas d'adresse IP, pas de machine locale.
 */
export function feedUrl(v: unknown): string {
  const raw = line(v, 1000).replace(/^webcals?:\/\//i, 'https://');
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new InvalidInput('Adresse illisible.');
  }
  if (u.protocol !== 'https:') throw new InvalidInput('L’adresse doit commencer par https:// ou webcal://.');
  if (u.username || u.password || u.port) throw new InvalidInput('Adresse refusée.');
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || /(^|\.)(localhost|local|internal)$/.test(host)) {
    throw new InvalidInput('Adresse refusée : il faut l’adresse publique de l’agenda.');
  }
  return u.toString();
}

export function addFeed(list: CalendarFeed[] | null, body: unknown, by: string, now = new Date()): { list: CalendarFeed[]; feed: CalendarFeed } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const current = list ?? [];
  if (current.length >= MAX_FEEDS) throw new InvalidInput('Dix agendas importés au plus.');
  const name = line(b.name, 60);
  if (!name) throw new InvalidInput('Donnez un nom à l’agenda.');
  const url = feedUrl(b.url);
  if (current.some((f) => f.url === url)) throw new InvalidInput('Cet agenda est déjà importé.');
  const color = typeof b.color === 'string' && COLOR.test(b.color) ? b.color.toLowerCase() : '#5b6b7f';
  const feed: CalendarFeed = { id: newId(), name, url, color, by, at: now.toISOString() };
  return { list: [...current, feed], feed };
}

/** Ce qu'un admin voit d'un agenda importé : l'adresse secrète réduite à son domaine. */
export const feedView = (f: CalendarFeed) => ({ id: f.id, name: f.name, color: f.color, host: new URL(f.url).hostname, by: f.by, at: f.at });

// ── Flux « Mes événements » ─────────────────────────────────────

/** Sorties VPDive envoyées par l'appli : vérifiées, au plus 200. */
export function outingSnapshots(v: unknown): OutingSnapshot[] {
  if (!Array.isArray(v)) throw new InvalidInput('Liste illisible.');
  return v.slice(0, 200).flatMap((o): OutingSnapshot[] => {
    if (!o || typeof o !== 'object') return [];
    const r = o as Record<string, unknown>;
    const token = typeof r.token === 'string' && /^[\w-]{1,80}$/.test(r.token) ? r.token : '';
    const start = typeof r.start === 'string' ? r.start : '';
    const end = typeof r.end === 'string' ? r.end : start;
    if (!token || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) return [];
    return [{ token, title: line(r.title, 200) || 'Sortie', start, end, allDay: r.allDay === true, location: line(r.location, 200) }];
  });
}

/**
 * Sorties gardées pour le flux : celles de la période relue sont remplacées
 * par la liste reçue, les autres restent ; celles finies depuis plus de 60 jours partent.
 */
export function mergeOutings(saved: OutingSnapshot[] | null, from: string, to: string, fresh: OutingSnapshot[], now = Date.now()): OutingSnapshot[] {
  const inRange = (o: OutingSnapshot) => o.start.slice(0, 10) >= from && o.start.slice(0, 10) <= to;
  const kept = (saved ?? []).filter((o) => !inRange(o));
  return [...kept, ...fresh.filter(inRange)].filter((o) => Date.parse(o.end) > now - 60 * 86_400_000).slice(-400);
}

/** Les événements du flux d'un membre : ses sorties VPDive, les événements où il participe, ceux de ses groupes. */
export function myFeed(uct: string, outings: OutingSnapshot[] | null, events: EventsDoc | null, groups: GroupsDoc | null, appUrl: string): FeedEvent[] {
  const mine = new Set(Object.values(groups ?? {}).filter((g) => g.members.some((m) => m.uct === uct)).map((g) => g.id));
  const out: FeedEvent[] = (outings ?? []).map((o) => ({ id: `sortie-${o.token}`, title: o.title, start: o.allDay ? o.start.slice(0, 10) : o.start, end: o.allDay ? o.end.slice(0, 10) : o.end, allDay: o.allDay, location: o.location, description: '', url: appUrl }));
  for (const e of Object.values(events ?? {})) {
    if (e.status !== 'approved') continue;
    const group = e.groupId ? groups?.[e.groupId] : undefined;
    if (!e.participants.some((p) => p.uct === uct) && !(e.groupId && mine.has(e.groupId))) continue;
    out.push({
      id: `evenement-${e.id}`,
      title: group ? `${e.title} (${group.name})` : e.title,
      start: e.start,
      end: e.end,
      allDay: e.allDay,
      location: e.location,
      description: e.description,
      url: appUrl,
    });
  }
  return out;
}

/** Événements importés tels que l'appli les montre (avec l'agenda d'origine). */
export const externalView = (feed: CalendarFeed, events: IcsEvent[]) => events.map((e) => ({ ...e, id: `${feed.id}:${e.id}`, feed: feed.id, feedName: feed.name, color: feed.color }));
