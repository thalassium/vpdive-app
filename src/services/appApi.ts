/**
 * Client of the app's own API (/api/app, server/handler.ts): roles in the app,
 * and the dives and safety sheets of each outing. Every call carries the VPDive
 * session; the server checks it with VPDive before answering.
 */
import { vpdive, SessionExpiredError } from './vpdive';
import type { OutingDoc } from '../lib/outing';
import type { CaseCheck, FfessmBrevet, FfessmRow, HaItem, LinkChoice } from '../lib/membership';
import type { Fiche, FicheLevel, FicheSession, FicheSummary, ReviewStatus } from '../lib/training';
import type { SheetFiche } from '../lib/trainingSheets';

/** Une demande d'inscription au club en attente de réponse. */
export interface RegistrationRequest {
  token: string;
  name: string;
  contact: string;
  picture: string;
  status: string;
}

/** Dernier export FFESSM déposé (licences ou brevets), partagé entre admins. */
export interface FfessmImport<Row = FfessmRow> {
  rows: Row[];
  period: string;
  by: string;
  at: string;
}

/** Une fiche VPDive écrite (ou refusée) par les corrections rapides, telle que le journal du serveur la garde. */
export interface MemberWriteLog {
  uct: string;
  name: string;
  kinds: string[];
  ok: boolean;
  message: string;
  /** La fiche d'avant (lib/memberWrite snapshot), de quoi tout remettre à la main. */
  before: unknown;
  by: string;
  /** Date ISO. */
  at: string;
}

export type AppRole = 'superadmin' | 'admin' | 'member';

export interface Me {
  id: number;
  /** Jeton d'adhésion au club : l'`id` de la personne dans la liste des membres. */
  uct: string;
  email: string;
  name: string;
  vpdiveAdmin: boolean;
  role: AppRole;
}

/** Un membre qui a un rôle dans l'appli (les autres sont de simples membres). */
export interface RoleEntry {
  /** Jeton d'adhésion au club, = MemberMatch.id. */
  uct: string;
  role: AppRole;
  vpdiveAdmin: boolean;
  /** Super-admin par réglage Vercel (SUPER_ADMIN_EMAILS) : ne se change pas dans l'appli. */
  lockedSuperAdmin: boolean;
  /** Admin VPDive à qui le rôle admin de l'appli a été retiré. */
  revoked: boolean;
}


/** Qui modifie une fiche de sortie (bail d'édition, server/handler.ts) ; `mine` : cet éditeur-ci. */
export interface OutingLock {
  uct: string;
  name: string;
  since: string;
  expiresAt: string;
  mine: boolean;
}

export type IgnoredDocs =Record<string, { name: string; by: string; at: string }>;

/** Ce que l'appelant peut faire des fiches de suivi : tout (admin), ou remplir les séances qu'il a encadrées (`me`). */
export interface FicheAccess {
  admin: boolean;
  me: string[];
}

/** Ce qu'on peut demander sur une fiche de suivi (server/training.ts, applyFicheOp). */
export type FicheOp =
  | { op: 'session'; session: string; patch: Partial<Pick<FicheSession, 'slot' | 'depth' | 'duration' | 'weight' | 'comment' | 'evals' | 'date'>> & { teacher?: string } }
  | { op: 'add_session'; date: string; slot: string; teacher?: string }
  | { op: 'remove_session'; session: string }
  | { op: 'ignore'; session: string; ignored: boolean }
  | { op: 'theory'; key: string; date: string; teacher: string; note: string }
  | { op: 'general'; text?: string; model?: string }
  | { op: 'review'; status: Record<string, ReviewStatus>; theoryDate: string; certDate: string; responsable: string }
  | { op: 'delete' };

export class AppApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown = null,
  ) {
    super(message);
  }
}

async function call<T>(query: string, init: { method?: 'GET' | 'POST'; body?: unknown; keepalive?: boolean } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/app?${query}`, {
      method: init.method ?? 'GET',
      headers: { ...vpdive.authHeaders(), Accept: 'application/json', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      // Requête qui doit partir même si la page se ferme (rendre la main en quittant).
      ...(init.keepalive ? { keepalive: true } : {}),
    });
  } catch {
    throw new AppApiError('Serveur de l’appli injoignable. Vérifiez votre connexion.', 0);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res.status === 401) throw new SessionExpiredError();
  if (!res.ok || !body) throw new AppApiError(body?.error ?? `Erreur du serveur de l’appli (HTTP ${res.status}).`, res.status, body);
  return body;
}

/** Appel au serveur de l'appli, pour les autres clients (services/communityApi.ts). */
export const appCall = call;

export const appApi = {
  me: () => call<Me>('action=me'),
  roles: () => call<{ roles: RoleEntry[] }>('action=roles').then((r) => r.roles),
  /** Rôles, et dernière connexion à l'appli de chaque membre (uct → date ISO). */
  rolesAndSeen: () => call<{ roles: RoleEntry[]; seen?: Record<string, string> }>('action=roles').then((r) => ({ roles: r.roles, seen: r.seen ?? {} })),
  setRole: (uct: string, change: { admin?: boolean; superAdmin?: boolean }) =>
    call<{ roles: RoleEntry[] }>('action=role', { method: 'POST', body: { uct, ...change } }).then((r) => r.roles),
  /** La fiche de la sortie (null : pas encore de fiche) et qui la modifie ; `client` : cet éditeur, pour savoir si c'est lui. */
  getOuting: (event: string, client = '') =>
    call<{ doc: OutingDoc | null; lock?: OutingLock | null }>(`action=outing&event=${encodeURIComponent(event)}${client ? `&client=${encodeURIComponent(client)}` : ''}`).then((r) => ({
      doc: r.doc,
      lock: r.lock ?? null,
    })),
  /**
   * Bail d'édition : prendre la main (acquire), la garder (renew), la rendre
   * (release). Refusé avec 423 (body.lock = qui la tient) si un autre la tient ;
   * `force` : la reprendre à soi-même sur un autre appareil. `rev` : révision
   * enregistrée, pour voir si la fiche a changé entre-temps.
   */
  outingLock: (event: string, op: 'acquire' | 'renew' | 'release', client: string, opts: { force?: boolean; keepalive?: boolean } = {}) =>
    call<{ lock: OutingLock | null; rev?: number }>(`action=outing_lock&event=${encodeURIComponent(event)}`, {
      method: 'POST',
      body: { op, client, ...(opts.force ? { force: true } : {}) },
      keepalive: opts.keepalive,
    }),
  /**
   * Rôles enregistrés dans l'appli (DP, pilote, sécurité) pour plusieurs sorties
   * (null : pas de fiche), et le nom des membres ajoutés sans inscription qui en tiennent un.
   */
  outingRoles: (events: string[]) =>
    call<{ roles: Record<string, Record<string, string[]> | null>; members?: Record<string, { id: string; name: string; picture?: string }[]> }>(
      `action=outing_roles&events=${events.map(encodeURIComponent).join(',')}`,
      { method: 'GET' },
    ).then((r) => ({ roles: r.roles, members: r.members ?? {} })),
  /** Suivi des documents : membres ignorés (uct → nom, qui, quand), partagés entre admins. */
  /** Gestion des adhésions : articles HelloAsso de la saison (année de fin). */
  helloasso: (season: number) => call<{ items: HaItem[] }>(`action=helloasso&season=${season}`).then((r) => r.items),
  ffessmImport: () => call<{ import: FfessmImport | null }>('action=ffessm&kind=licences').then((r) => r.import),
  saveFfessmImport: (rows: FfessmRow[], period: string) => call<{ import: FfessmImport }>('action=ffessm&kind=licences', { method: 'POST', body: { rows, period } }).then((r) => r.import),
  ffessmBrevets: () => call<{ import: FfessmImport<FfessmBrevet> | null }>('action=ffessm&kind=brevets').then((r) => r.import),
  saveFfessmBrevets: (rows: FfessmBrevet[], period: string) =>
    call<{ import: FfessmImport<FfessmBrevet> }>('action=ffessm&kind=brevets', { method: 'POST', body: { rows, period } }).then((r) => r.import),
  /** Demandes d'inscription au club en attente (ancienne interface VPDive, lue par le serveur). */
  registrationRequests: () => call<{ requests: RegistrationRequest[] }>('action=registration_requests').then((r) => r.requests),
  decideRegistration: (token: string, decision: 'member' | 'guest' | 'refuse') =>
    call<{ requests: RegistrationRequest[] }>('action=registration_requests', { method: 'POST', body: { token, decision } }).then((r) => r.requests),
  brevetMap: () => call<{ map: Record<string, string[]> }>('action=brevet_map').then((r) => r.map),
  setBrevetMap: (brevet: string, levels: string[]) => call<{ map: Record<string, string[]> }>('action=brevet_map', { method: 'POST', body: { brevet, levels } }).then((r) => r.map),
  memberLinks: () => call<{ links: Record<string, LinkChoice> }>('action=member_links').then((r) => r.links),
  setMemberLink: (key: string, uct: string | null, relation?: 'parent') =>
    call<{ links: Record<string, LinkChoice> }>('action=member_links', { method: 'POST', body: { key, uct, ...(relation ? { relation } : {}) } }).then((r) => r.links),
  /** Cas d'arbitrage vérifiés à la main : clé « personne|cas » → qui, quand, commentaire. */
  arbitrageChecks: () => call<{ checks: Record<string, CaseCheck> }>('action=arbitrage_checks').then((r) => r.checks),
  /** checked : true coche, false décoche ; absent : met seulement le commentaire à jour. */
  setArbitrageCheck: (key: string, checked: boolean | undefined, comment = '') =>
    call<{ checks: Record<string, CaseCheck> }>('action=arbitrage_checks', { method: 'POST', body: { key, ...(checked !== undefined ? { checked } : {}), comment } }).then((r) => r.checks),
  /** Journal des fiches VPDive écrites par les corrections rapides (avec la fiche d'avant). */
  logMemberWrite: (w: { uct: string; name: string; kinds: string[]; ok: boolean; message: string; before: unknown }) =>
    call<{ ok: true }>('action=member_writes', { method: 'POST', body: w }),
  /** Le journal des écritures, dans l'ordre où elles ont été faites (les 300 dernières). */
  memberWrites: () => call<{ writes: MemberWriteLog[] }>('action=member_writes').then((r) => r.writes),
  /**
   * Fiches de suivi de formation : toutes pour un admin, celles de ses élèves pour un encadrant.
   * `me` : les identifiants sous lesquels l'appelant figure comme enseignant d'une séance.
   */
  fiches: () => call<FicheAccess & { fiches: FicheSummary[] }>('action=training'),
  fiche: (id: string) => call<FicheAccess & { fiche: Fiche }>(`action=training&fiche=${encodeURIComponent(id)}`),
  /**
   * Fiche créée à la main pour un membre de l'annuaire (admins). `content` : une fiche du classeur du
   * club à reprendre (lib/trainingSheets.ts) ; refusé avec 409 si ce membre a déjà une fiche de ce
   * niveau. Sans `content`, la fiche déjà là est rendue telle quelle (`created` : false).
   */
  createFiche: (input: { uct: string; name: string; picture?: string; level: FicheLevel; content?: Pick<SheetFiche, 'model' | 'sessions' | 'theory' | 'general' | 'review'> }) =>
    call<{ fiche: Fiche; created: boolean }>('action=training', { method: 'POST', body: { op: 'create', ...input } }),
  /** Une opération sur une fiche (server/training.ts, applyFicheOp) ; rend la fiche d'après, null si elle est supprimée. */
  ficheOp: (id: string, op: FicheOp) => call<{ fiche: Fiche | null }>(`action=training&fiche=${encodeURIComponent(id)}`, { method: 'POST', body: op }).then((r) => r.fiche),
  docsIgnored: () => call<{ ignored: IgnoredDocs }>('action=docs_ignored').then((r) => r.ignored),
  setDocsIgnored: (uct: string, name: string, ignore: boolean) =>
    call<{ ignored: IgnoredDocs }>('action=docs_ignored', { method: 'POST', body: { uct, name, ignore } }).then((r) => r.ignored),
  /**
   * Refusé avec 409 (body.doc = la version plus récente) si quelqu'un a enregistré
   * entre-temps, 423 (body.lock) si un autre tient la main, 503 (body.retry) si un
   * autre enregistrement de la sortie est en cours : réessayer.
   */
  saveOuting: (event: string, doc: OutingDoc, baseRev: number, client = '') =>
    call<{ doc: OutingDoc }>(`action=outing&event=${encodeURIComponent(event)}`, { method: 'POST', body: { doc, baseRev, client } }).then((r) => r.doc),
  /**
   * Logout: the server drops its cached copy of this session. Call it before
   * vpdive.logout() (the headers are still needed). Never rejects: fire-and-forget safe.
   */
  logout: (): Promise<void> =>
    call<{ ok: boolean }>('action=logout', { method: 'POST' }).then(
      () => undefined,
      () => undefined,
    ),
  /**
   * Erreur du navigateur remontée au serveur (écran planté, erreur non rattrapée) : voir
   * lib/clientErrors.ts, qui trie, tronque et limite les envois. Sans session (le serveur
   * l'exige), ou si l'envoi échoue, rien ne se passe : ne rejette jamais, rien à attendre.
   * `keepalive` : l'envoi part même si la page se recharge juste après.
   */
  reportClientError: (report: { message: string; stack?: string; url?: string; where?: string }): Promise<void> => {
    let auth: Record<string, string>;
    try {
      auth = vpdive.authHeaders();
    } catch {
      return Promise.resolve();
    }
    try {
      return fetch('/api/app?action=client_error', {
        method: 'POST',
        keepalive: true,
        headers: { ...auth, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      }).then(
        () => undefined,
        () => undefined,
      );
    } catch {
      return Promise.resolve();
    }
  },
};
