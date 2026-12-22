/**
 * Routes de l'agenda participatif et des groupes de travail (server/community.ts).
 *
 *   GET  ?action=club_events&from=AAAA-MM-JJ&to=AAAA-MM-JJ   événements du club et des agendas importés
 *   POST ?action=club_events {op: propose|edit|review|delete|join|leave, …}
 *   GET  ?action=groups                                       projets (groupes de travail)
 *   POST ?action=groups {op: create|create_chat|update|delete|join|leave|remove, …}
 *                                                            create : tous ; update/delete : créateur ou admin ; remove : admins ;
 *                                                            add {id, member: {uct, name}} : membres du projet et admins ;
 *                                                            create_chat {name, members} : tous, groupe de discussion privé
 *                                                            (hors Engagement ; join refusé, on y est ajouté)
 *   GET  ?action=my_groups                                    projets dont l'appelant est membre, avec leur dernier message
 *                                                            et ses non-lus (messages des autres après sa marque de lecture)
 *   GET  ?action=themes                                       thèmes : version de leur visuel, nom choisi
 *   POST ?action=themes&op=cover {id, image|null}             super-admins : visuel d'un thème
 *   POST ?action=themes {op: rename, id, name}                super-admins : nom d'un thème (vide : celui de l'appli)
 *   GET  ?action=cover&theme=<thème>&v=<version>              visuel d'un thème (data URL, gardé en cache)
 *   GET  ?action=push                                         clé publique des notifications (null : coupées)
 *   POST ?action=push {op: subscribe, subscription} | {op: unsubscribe, endpoint}   appareils de l'appelant
 *   POST ?action=push {op: mute, id, muted}                   sourdine d'un groupe pour l'appelant
 *   GET  ?action=thread&id=<projet>[&read=1]                  fil de discussion d'un projet ; read=1 : membres, le marque lu
 *   POST ?action=thread {op: post|edit|delete, id, …}         écrire : membres du projet ; modifier : auteur ; supprimer : auteur ou admin
 *   GET  ?action=calendar_feeds                               admins : agendas importés (adresse masquée)
 *   POST ?action=calendar_feeds {op: add|remove, …}            admins
 *   GET  ?action=ical_link                                    jeton du flux « Mes événements » (créé au besoin)
 *   POST ?action=ical_link {op: 'reset'}                      nouveau jeton (l'ancien lien cesse de marcher)
 *   POST ?action=my_outings {from, to, items}                 sorties VPDive où le membre est inscrit (pour son flux)
 *   GET  ?action=ical&t=<jeton>                               public : le flux .ics du membre (abonnement)
 *
 * Stockage :
 *   club:<id>:club-events              événements proposés et validés
 *   club:<id>:groups                   projets (groupes de travail)
 *   club:<id>:theme-covers             version du visuel de chaque thème
 *   club:<id>:theme-names              noms choisis des thèmes
 *   club:<id>:theme-cover:<thème>      visuel d'un thème
 *   club:<id>:thread:<projet>          fil de discussion d'un projet
 *   club:<id>:read:<uct>               marque de lecture de chaque groupe d'un membre [13 mois]
 *   club:<id>:push:<uct>               appareils d'un membre abonnés aux notifications [13 mois après le dernier abonnement]
 *   club:<id>:mute:<uct>               groupes qu'un membre a mis en sourdine [13 mois après le dernier changement]
 *   club:<id>:calendar-feeds           agendas importés (adresses secrètes)
 *   club:<id>:calendar-cache:<feed>    événements lus dans un agenda importé [15 min]
 *   club:<id>:my-outings:<uct>         sorties VPDive d'un membre, pour son flux [90 jours]
 *   club:<id>:ical-token:<uct>         jeton du flux d'un membre
 *   ical:<jeton>                       → { clubId, uct } (lecture publique du flux)
 */
import type { Caller } from './auth.js';
import { HttpError } from './auth.js';
import type { Store } from './store.js';
import { log } from './log.js';
import { addSub, isGone, removeSubs, validSub, type PushPayload, type PushService, type SavedSub } from './push.js';
import { parseIcs, writeIcs, type IcsEvent } from './ical.js';
import {
  Forbidden,
  InvalidInput,
  canRead,
  createChat,
  addFeed,
  addMember,
  canManage,
  coverImage,
  createGroup,
  deleteMessage,
  editMessage,
  deleteEvent,
  deleteGroup,
  editEvent,
  eventFields,
  externalView,
  feedUrl,
  feedView,
  groupFields,
  groupSummary,
  isMember,
  markOf,
  setMark,
  joinEvent,
  joinGroup,
  needGroup,
  postMessage,
  themesView,
  validId,
  validTheme,
  mergeOutings,
  myFeed,
  newSecret,
  outingSnapshots,
  proposeEvent,
  removeMember,
  renameTheme,
  reviewEvent,
  updateGroup,
  visibleEvents,
  type CalendarFeed,
  type EventsDoc,
  type GroupsDoc,
  type ReadMarks,
  type OutingSnapshot,
  type Person,
  type ThemeCoversDoc,
  type ThemeNamesDoc,
  type ThreadMessage,
  type WorkGroup,
} from './community.js';

type Role = 'superadmin' | 'admin' | 'member';

export interface CommunityContext {
  request: Request;
  url: URL;
  store: Store;
  caller: Caller;
  role: Role;
  /** Membres qui ont ouvert l'appli, avec leur nom VPDive. */
  known: Record<string, { name: string }>;
  updateShared: <T>(store: Store, key: string, change: (current: T | null) => T) => Promise<T>;
  parseBody: (text: string) => Record<string, unknown> | null;
  /** Lecture d'un agenda importé (remplaçable dans les tests). */
  fetchFeed?: (url: string) => Promise<string>;
  /** Notifications web ; null sans clés VAPID (remplaçable dans les tests). */
  push?: PushService | null;
}

const eventsKey = (club: string) => `club:${club}:club-events`;
const groupsKey = (club: string) => `club:${club}:groups`;
const themeCoversKey = (club: string) => `club:${club}:theme-covers`;
const themeNamesKey = (club: string) => `club:${club}:theme-names`;
const coverKey = (club: string, theme: string) => `club:${club}:theme-cover:${theme}`;
const threadKey = (club: string, id: string) => `club:${club}:thread:${id}`;
const readKey = (club: string, uct: string) => `club:${club}:read:${uct}`;
const pushKey = (club: string, uct: string) => `club:${club}:push:${uct}`;
const muteKey = (club: string, uct: string) => `club:${club}:mute:${uct}`;
const feedsKey = (club: string) => `club:${club}:calendar-feeds`;
const feedCacheKey = (club: string, feed: string) => `club:${club}:calendar-cache:${feed}`;
const outingsKey = (club: string, uct: string) => `club:${club}:my-outings:${uct}`;
const tokenKey = (club: string, uct: string) => `club:${club}:ical-token:${uct}`;
const secretKey = (token: string) => `ical:${token}`;

const FEED_CACHE_S = 900;
const FEED_FAILED_S = 300;
const OUTINGS_TTL_S = 90 * 86_400;
const MAX_FEED_BYTES = 4_000_000;
const MAX_BODY = 60_000;
/** Un visuel en data URL (community.ts MAX_COVER) et son enveloppe JSON. */
const MAX_COVER_BODY = 420_000;

export const COMMUNITY_ACTIONS = new Set(['club_events', 'groups', 'my_groups', 'themes', 'cover', 'thread', 'push', 'calendar_feeds', 'ical_link', 'my_outings']);

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Lit un agenda en ligne : 8 s au plus, 4 Mo au plus, une redirection au plus (revérifiée). */
export async function fetchFeedText(url: string): Promise<string> {
  let target = url;
  for (let hop = 0; hop < 2; hop++) {
    const res = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Accept: 'text/calendar, */*' } });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) break;
      target = feedUrl(new URL(loc, target).toString());
      continue;
    }
    if (!res.ok) throw new HttpError(502, `L’agenda répond ${res.status}.`);
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_FEED_BYTES) throw new HttpError(502, 'Agenda trop gros.');
    const body = await res.text();
    if (body.length > MAX_FEED_BYTES) throw new HttpError(502, 'Agenda trop gros.');
    if (!body.includes('BEGIN:VCALENDAR')) throw new HttpError(502, 'Ce lien ne mène pas à un agenda iCal.');
    return body;
  }
  throw new HttpError(502, 'L’agenda redirige trop.');
}

/** Fenêtre gardée en cache pour un agenda importé : 3 mois en arrière, 15 en avant. */
function cacheWindow(now = new Date()): [Date, Date] {
  return [new Date(now.getFullYear(), now.getMonth() - 3, 1), new Date(now.getFullYear(), now.getMonth() + 15, 1)];
}

async function feedEvents(store: Store, club: string, feed: CalendarFeed, read: (url: string) => Promise<string>): Promise<IcsEvent[]> {
  const cached = await store.get<IcsEvent[] | 'failed'>(feedCacheKey(club, feed.id));
  if (cached === 'failed') throw new HttpError(502, 'Agenda injoignable.');
  if (cached) return cached;
  const [from, to] = cacheWindow();
  let events: IcsEvent[];
  try {
    events = parseIcs(await read(feed.url), from, to);
  } catch (e) {
    // Un agenda en panne n'impose pas son attente (jusqu'à 8 s) à chaque chargement.
    await store.set(feedCacheKey(club, feed.id), 'failed', { ex: FEED_FAILED_S });
    throw e;
  }
  await store.set(feedCacheKey(club, feed.id), events, { ex: FEED_CACHE_S });
  return events;
}

const overlaps = (e: IcsEvent, from: string, to: string) => e.end.slice(0, 10) >= from && e.start.slice(0, 10) <= to;

/** Les projets, pour Engagement : les groupes de discussion (privés) n'y sont pas. */
const sorted = (doc: GroupsDoc | null) =>
  Object.values(doc ?? {})
    .filter((g) => !g.chat)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

/** Erreurs de saisie → 400 ; le reste remonte tel quel. */
async function guard<T>(run: () => Promise<T> | T): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof InvalidInput) throw new HttpError(400, e.message);
    if (e instanceof Forbidden) throw new HttpError(403, e.message);
    throw e;
  }
}

async function readBody(ctx: CommunityContext, max = MAX_BODY): Promise<Record<string, unknown>> {
  const text = await ctx.request.text();
  if (text.length > max) throw new HttpError(413, 'Demande trop grosse.');
  return ctx.parseBody(text) ?? {};
}

/**
 * Marque lu le fil d'un groupe jusqu'à son dernier message, et le rend.
 * Une marque par membre : lu sur un appareil, lu sur les autres.
 */
async function markRead(ctx: CommunityContext, club: string, uct: string, id: string, groups: GroupsDoc | null): Promise<ThreadMessage[]> {
  const { store } = ctx;
  const [thread, marks] = await Promise.all([store.get<ThreadMessage[]>(threadKey(club, id)), store.get<ReadMarks>(readKey(club, uct))]);
  const mark = markOf(thread);
  // Sous verrou, relu : deux groupes lus en même temps (téléphone et ordinateur) ne s'effacent pas.
  // Verrou pris (l'autre appareil écrit à l'instant) : le fil se lit quand même, la marque suivra à la prochaine lecture.
  if (mark && marks?.[id]?.id !== mark.id)
    await ctx.updateShared<ReadMarks>(store, readKey(club, uct), (cur) => setMark(cur, id, mark, groups, uct)).catch((e: unknown) => {
      if (!(e instanceof HttpError && e.status === 409)) throw e;
    });
  return thread ?? [];
}

/**
 * Prévient les autres membres du groupe d'un nouveau message, sur chacun de leurs appareils abonnés.
 * Attendu avant de répondre (une fonction Vercel s'arrête après sa réponse) ; 5 s au plus par appareil.
 * Un appareil que le service ne connaît plus est oublié ; un autre échec est seulement journalisé.
 */
async function notify(ctx: CommunityContext, club: string, g: WorkGroup, m: ThreadMessage): Promise<void> {
  const { push, store } = ctx;
  const members = g.members.filter((p) => p.uct !== m.by.uct);
  if (!push || !members.length) return;
  // Appareils et sourdines de tous les membres en une commande.
  const read = await store.getMany<SavedSub[] | string[]>([...members.map((p) => pushKey(club, p.uct)), ...members.map((p) => muteKey(club, p.uct))]);
  const muted = (i: number) => (read[members.length + i] as string[] | null)?.includes(g.id);
  const others = members.filter((_, i) => !muted(i));
  const lists = members.map((_, i) => read[i] as SavedSub[] | null).filter((_, i) => !muted(i));
  const flat = m.text.replace(/\s+/g, ' ');
  const body = `${m.by.name.split(' ')[0]} : ${flat.length > 140 ? `${flat.slice(0, 139)}…` : flat}`;
  const payload = JSON.stringify({ title: g.name, body, group: g.id } satisfies PushPayload);
  await Promise.all(
    others.map(async (p, i) => {
      const gone: string[] = [];
      await Promise.all(
        (lists[i] ?? []).map((s) =>
          push.send(s, payload).catch((e: unknown) => {
            if (isGone(e)) gone.push(s.endpoint);
            else log('warn', { action: 'push', message: 'Notification non envoyée', status: (e as { statusCode?: number }).statusCode });
          }),
        ),
      );
      if (gone.length) await ctx.updateShared<SavedSub[]>(store, pushKey(club, p.uct), (cur) => removeSubs(cur, gone)).catch(() => {});
    }),
  );
}

/** Les routes de l'agenda participatif et des groupes ; null si l'action n'en est pas une. */
export async function communityAction(action: string, ctx: CommunityContext): Promise<Response | null> {
  if (!COMMUNITY_ACTIONS.has(action)) return null;
  const { request, url, store, caller, role } = ctx;
  const club = caller.clubId;
  const admin = role !== 'member';
  const me: Person = { uct: caller.uct, name: caller.name || caller.email };
  const read = ctx.fetchFeed ?? fetchFeedText;

  if (action === 'club_events' && request.method === 'GET') {
    const from = url.searchParams.get('from') ?? '';
    const to = url.searchParams.get('to') ?? '';
    if (!YMD.test(from) || !YMD.test(to) || to < from) throw new HttpError(400, 'Période illisible.');
    const [events, feeds] = await Promise.all([store.get<EventsDoc>(eventsKey(club)), store.get<CalendarFeed[]>(feedsKey(club))]);
    const external: ReturnType<typeof externalView> = [];
    const failed: string[] = [];
    // Un agenda importé qui ne répond pas n'empêche pas d'afficher les autres.
    await Promise.all(
      (feeds ?? []).map(async (f) => {
        try {
          external.push(...externalView(f, (await feedEvents(store, club, f, read)).filter((e) => overlaps(e, from, to))));
        } catch {
          failed.push(f.name);
        }
      }),
    );
    return json({
      events: visibleEvents(events, new Date(`${from}T00:00:00Z`), new Date(`${to}T23:59:59Z`), me, admin),
      external,
      failed,
    });
  }

  if (action === 'club_events' && request.method === 'POST') {
    const body = await readBody(ctx);
    const op = body.op;
    let result: unknown = null;
    // Une action d'un projet se propose depuis le projet : réservé à ses membres (et aux admins).
    if ((op === 'propose' || op === 'edit') && !admin) {
      const groupId = (body.event as { groupId?: unknown } | undefined)?.groupId;
      if (typeof groupId === 'string' && groupId) {
        const groups = await store.get<GroupsDoc>(groupsKey(club));
        if (!isMember(groups?.[groupId], me.uct)) throw new HttpError(403, 'Rejoignez le projet pour y proposer une action.');
      }
    }
    await guard(() =>
      ctx.updateShared<EventsDoc>(store, eventsKey(club), (doc) => {
        if (op === 'propose') {
          const r = proposeEvent(doc, eventFields(body.event), me, admin);
          result = r.event;
          return r.doc;
        }
        if (op === 'edit') return editEvent(doc, body.id, eventFields(body.event), me, admin);
        if (op === 'review') {
          if (!admin) throw new HttpError(403, 'Réservé aux admins.');
          return reviewEvent(doc, body.id, body.approve === true, body.note, me);
        }
        if (op === 'delete') return deleteEvent(doc, body.id, me, admin);
        if (op === 'join' || op === 'leave') return joinEvent(doc, body.id, me, op === 'join');
        throw new HttpError(400, 'Opération inconnue.');
      }),
    );
    return json({ ok: true, event: result });
  }

  if (action === 'groups' && request.method === 'GET') {
    return json({ groups: sorted(await store.get<GroupsDoc>(groupsKey(club))) });
  }

  if (action === 'my_groups' && request.method === 'GET') {
    const [groups, marks, muted] = await Promise.all([
      store.get<GroupsDoc>(groupsKey(club)),
      store.get<ReadMarks>(readKey(club, me.uct)),
      store.get<string[]>(muteKey(club, me.uct)),
    ]);
    const mine = Object.values(groups ?? {}).filter((g) => isMember(g, me.uct));
    // Tous les fils en une commande : la liste se relit souvent, une lecture par groupe coûterait cher.
    const threads = await store.getMany<ThreadMessage[]>(mine.map((g) => threadKey(club, g.id)));
    return json({
      groups: mine.map((g, i) => ({ ...groupSummary(g, threads[i] ?? null, me.uct, marks?.[g.id]), ...(muted?.includes(g.id) ? { muted: true as const } : {}) })),
    });
  }

  if (action === 'groups' && request.method === 'POST') {
    const body = await readBody(ctx);
    const kind = body.op;
    if (kind === 'remove' && !admin) throw new HttpError(403, 'Réservé aux admins.');
    const manager = async () => {
      const g = await guard(async () => needGroup(await store.get<GroupsDoc>(groupsKey(club)), body.id));
      if (!canManage(g, me, admin)) throw new HttpError(403, 'Réservé à son créateur et aux admins.');
      return g;
    };
    const out: { group?: WorkGroup; arriving?: string } = {};
    const arriving = kind === 'join' ? me.uct : kind === 'add' ? (body.member as Partial<Person> | undefined)?.uct : undefined;
    if (kind === 'update' || kind === 'delete') out.group = await manager();
    const saved = await guard(() =>
      ctx.updateShared<GroupsDoc>(store, groupsKey(club), (doc) => {
        if (typeof body.id === 'string' && typeof arriving === 'string' && !isMember(doc?.[body.id], arriving)) out.arriving = arriving;
        if (kind === 'create' || kind === 'create_chat') {
          const r = kind === 'create' ? createGroup(doc, groupFields(body.group), me) : createChat(doc, body.name, body.members, me, ctx.known);
          out.group = r.group;
          return r.doc;
        }
        if (kind === 'update') return updateGroup(doc, body.id, body.group);
        if (kind === 'delete') return deleteGroup(doc, body.id);
        if (kind === 'remove') return removeMember(doc, body.id, body.uct);
        if (kind === 'add') return addMember(doc, body.id, body.member, me, admin, ctx.known);
        if (kind === 'join' || kind === 'leave') return joinGroup(doc, body.id, me, kind === 'join');
        throw new HttpError(400, 'Opération inconnue.');
      }),
    );
    const { group } = out;
    if (kind === 'delete' && group) await store.del(threadKey(club, group.id));
    // Qui arrive dans un groupe ne trouve pas son historique en non-lus.
    if (out.arriving && isMember(saved[body.id as string], out.arriving)) await markRead(ctx, club, out.arriving, body.id as string, saved);
    return json({ groups: sorted(saved), ...((kind === 'create' || kind === 'create_chat') && group ? { id: group.id } : {}) });
  }

  if (action === 'themes' && request.method === 'GET') {
    const [covers, names] = await Promise.all([store.get<ThemeCoversDoc>(themeCoversKey(club)), store.get<ThemeNamesDoc>(themeNamesKey(club))]);
    return json({ themes: themesView(covers, names) });
  }

  if (action === 'themes' && request.method === 'POST') {
    if (role !== 'superadmin') throw new HttpError(403, 'Réservé aux super-admins.');
    if (url.searchParams.get('op') !== 'cover') {
      const body = await readBody(ctx);
      if (body.op !== 'rename') throw new HttpError(400, 'Opération inconnue.');
      const names = await guard(() => ctx.updateShared<ThemeNamesDoc>(store, themeNamesKey(club), (cur) => renameTheme(cur, body.id, body.name)));
      return json({ themes: themesView(await store.get<ThemeCoversDoc>(themeCoversKey(club)), names) });
    }
    // Le visuel s'envoie seul (?op=cover) : seule demande autorisée à être lourde.
    const body = await readBody(ctx, MAX_COVER_BODY);
    if (!validTheme(body.id)) throw new HttpError(400, 'Thème inconnu.');
    const id = body.id;
    const image = body.image === null ? null : await guard(() => coverImage(body.image));
    if (image) await store.set(coverKey(club, id), image);
    else await store.del(coverKey(club, id));
    const stamp = image ? new Date().toISOString() : undefined;
    const covers = await ctx.updateShared<ThemeCoversDoc>(store, themeCoversKey(club), (cur) => ({ ...cur, [id]: stamp }));
    return json({ themes: themesView(covers, await store.get<ThemeNamesDoc>(themeNamesKey(club))) });
  }

  if (action === 'cover' && request.method === 'GET') {
    const id = url.searchParams.get('theme');
    if (!validTheme(id)) throw new HttpError(400, 'Thème inconnu.');
    const image = await store.get<string>(coverKey(club, id));
    if (!image) throw new HttpError(404, 'Pas de visuel.');
    // L'adresse porte la version du visuel (v=) : un nouveau visuel change d'adresse.
    return new Response(JSON.stringify({ image }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=31536000, immutable' } });
  }

  if (action === 'thread' && request.method === 'GET') {
    const id = url.searchParams.get('id');
    if (!validId(id)) throw new HttpError(400, 'Projet inconnu.');
    if (url.searchParams.get('read') === '1') {
      const groups = await store.get<GroupsDoc>(groupsKey(club));
      if (!isMember(groups?.[id], me.uct)) throw new HttpError(403, 'Réservé aux membres du groupe.');
      return json({ messages: await markRead(ctx, club, me.uct, id, groups) });
    }
    const [groups, messages] = await Promise.all([store.get<GroupsDoc>(groupsKey(club)), store.get<ThreadMessage[]>(threadKey(club, id))]);
    if (!canRead(groups?.[id], me.uct, admin)) throw new HttpError(403, 'Réservé aux membres du groupe.');
    return json({ messages: messages ?? [] });
  }

  if (action === 'thread' && request.method === 'POST') {
    const body = await readBody(ctx);
    const g = await guard(async () => needGroup(await store.get<GroupsDoc>(groupsKey(club)), body.id));
    let list: ThreadMessage[];
    if (body.op === 'post') {
      if (!isMember(g, me.uct)) throw new HttpError(403, 'Rejoignez le projet pour y écrire.');
      list = await guard(() => ctx.updateShared<ThreadMessage[]>(store, threadKey(club, g.id), (cur) => postMessage(cur, body.text, me)));
      const posted = list.at(-1);
      if (posted) await notify(ctx, club, g, posted);
    } else if (body.op === 'delete') {
      list = await guard(() => ctx.updateShared<ThreadMessage[]>(store, threadKey(club, g.id), (cur) => deleteMessage(cur, body.message, me, admin)));
    } else if (body.op === 'edit') {
      if (!isMember(g, me.uct)) throw new HttpError(403, 'Réservé aux membres du groupe.');
      list = await guard(() => ctx.updateShared<ThreadMessage[]>(store, threadKey(club, g.id), (cur) => editMessage(cur, body.message, body.text, me)));
    } else throw new HttpError(400, 'Opération inconnue.');
    return json({ messages: list });
  }

  // Notifications web de cet appareil : la clé publique pour s'abonner, l'abonnement, le désabonnement.
  if (action === 'push') {
    if (request.method === 'GET') return json({ publicKey: ctx.push?.publicKey ?? null });
    if (request.method === 'POST') {
      const body = await readBody(ctx);
      if (body.op === 'subscribe') {
        if (!ctx.push) throw new HttpError(503, 'Les notifications ne sont pas disponibles.');
        const sub = validSub(body.subscription);
        if (!sub) throw new HttpError(400, 'Abonnement illisible.');
        await ctx.updateShared<SavedSub[]>(store, pushKey(club, me.uct), (cur) => addSub(cur, sub));
        return json({ ok: true });
      }
      if (body.op === 'mute') {
        const groups = await store.get<GroupsDoc>(groupsKey(club));
        const g = await guard(() => needGroup(groups, body.id));
        if (!isMember(g, me.uct)) throw new HttpError(403, 'Réservé aux membres du groupe.');
        const on = body.muted === true;
        // Ne garde que les groupes dont il est encore membre : la liste ne grossit pas avec les groupes quittés.
        await ctx.updateShared<string[]>(store, muteKey(club, me.uct), (cur) => [
          ...(cur ?? []).filter((id) => id !== g.id && isMember(groups?.[id], me.uct)),
          ...(on ? [g.id] : []),
        ]);
        return json({ ok: true });
      }
      if (body.op === 'unsubscribe') {
        if (typeof body.endpoint !== 'string') throw new HttpError(400, 'Appareil inconnu.');
        const endpoint = body.endpoint;
        await ctx.updateShared<SavedSub[]>(store, pushKey(club, me.uct), (cur) => removeSubs(cur, [endpoint]));
        return json({ ok: true });
      }
      throw new HttpError(400, 'Opération inconnue.');
    }
  }

  if (action === 'calendar_feeds') {
    if (!admin) throw new HttpError(403, 'Réservé aux admins.');
    if (request.method === 'GET') return json({ feeds: ((await store.get<CalendarFeed[]>(feedsKey(club))) ?? []).map(feedView) });
    if (request.method === 'POST') {
      const body = await readBody(ctx);
      if (body.op === 'add') {
        // Lu une première fois avant d'être gardé : une adresse fausse est refusée tout de suite.
        const url0 = await guard(() => feedUrl(body.url));
        let count: number;
        try {
          const [from, to] = cacheWindow();
          count = parseIcs(await read(url0), from, to).length;
        } catch (e) {
          if (e instanceof HttpError) throw new HttpError(400, e.message);
          throw new HttpError(400, 'Cet agenda est illisible.');
        }
        const list = await guard(() => ctx.updateShared<CalendarFeed[]>(store, feedsKey(club), (cur) => addFeed(cur, { ...body, url: url0 }, me.name).list));
        return json({ feeds: list.map(feedView), count });
      }
      if (body.op === 'remove') {
        const list = await ctx.updateShared<CalendarFeed[]>(store, feedsKey(club), (cur) => (cur ?? []).filter((f) => f.id !== body.id));
        if (typeof body.id === 'string') await store.del(feedCacheKey(club, body.id));
        return json({ feeds: list.map(feedView) });
      }
      throw new HttpError(400, 'Opération inconnue.');
    }
  }

  if (action === 'ical_link') {
    const current = await store.get<string>(tokenKey(club, caller.uct));
    if (request.method === 'GET' && current) {
      // La sauvegarde ne garde que club:* : après une restauration, la clé inverse manque.
      if (!(await store.get(secretKey(current)))) await store.set(secretKey(current), { clubId: club, uct: caller.uct });
      return json({ token: current });
    }
    if (request.method === 'POST' || request.method === 'GET') {
      const reset = request.method === 'POST';
      if (reset && (await readBody(ctx)).op !== 'reset') throw new HttpError(400, 'Opération inconnue.');
      // Sous verrou, relu : deux visites simultanées ne créent pas deux jetons, dont un qu'aucun « reset » n'effacerait.
      let old = current;
      const token = await ctx.updateShared<string>(store, tokenKey(club, caller.uct), (cur) => {
        old = cur;
        return cur && !reset ? cur : newSecret();
      });
      await store.set(secretKey(token), { clubId: club, uct: caller.uct });
      if (old && old !== token) await store.del(secretKey(old));
      return json({ token });
    }
  }

  if (action === 'my_outings' && request.method === 'POST') {
    const body = await readBody(ctx);
    const from = typeof body.from === 'string' ? body.from : '';
    const to = typeof body.to === 'string' ? body.to : '';
    if (!YMD.test(from) || !YMD.test(to)) throw new HttpError(400, 'Période illisible.');
    const items = await guard(() => outingSnapshots(body.items));
    const key = outingsKey(club, caller.uct);
    await store.set(key, mergeOutings(await store.get<OutingSnapshot[]>(key), from, to, items), { ex: OUTINGS_TTL_S });
    return json({ ok: true });
  }

  throw new HttpError(405, 'Méthode refusée.');
}

/** Le flux .ics d'un membre, par son jeton secret (route publique, sans session VPDive). */
export async function icalFeed(store: Store, token: string, origin: string): Promise<Response> {
  if (!/^[\w-]{40,60}$/.test(token)) return new Response('Lien inconnu.', { status: 404 });
  const owner = await store.get<{ clubId: string; uct: string }>(secretKey(token));
  if (!owner) return new Response('Lien inconnu ou remplacé.', { status: 404 });
  const [outings, events, groups] = await Promise.all([
    store.get<OutingSnapshot[]>(outingsKey(owner.clubId, owner.uct)),
    store.get<EventsDoc>(eventsKey(owner.clubId)),
    store.get<GroupsDoc>(groupsKey(owner.clubId)),
  ]);
  const body = writeIcs('Septentrion · Mes événements', myFeed(owner.uct, outings, events, groups, origin));
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="septentrion.ics"',
      'Cache-Control': 'private, max-age=300',
      'X-Robots-Tag': 'noindex',
    },
  });
}
