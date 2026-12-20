/**
 * Session d'édition d'une fiche de sortie (menu DP) : la fiche affichée, la
 * révision sur laquelle elle s'appuie, la main (bail d'édition, server/handler.ts),
 * l'état d'enregistrement et le brouillon gardé sur l'appareil.
 *
 * Une modification part après un court délai, une sauvegarde à la fois, après
 * avoir pris la main. 409 : quelqu'un a enregistré entre-temps (conflit à
 * trancher). 423 : un autre tient la main (retour à la version du serveur, la
 * saisie reste en brouillon). La main se renouvelle toutes les 30 s ; sans elle,
 * la fiche est relue toutes les 20 s.
 *
 * Sans React : le réseau, le stockage des brouillons et l'horloge sont fournis.
 */
import {
  adoptRegistrations,
  newOuting,
  normalizeOuting,
  normalizePlans,
  pruneOrphans,
  sameContent,
  syncWithRoster,
  withGuests,
  type Dive,
  type OutingDoc,
} from './outing';
import { message } from './errors';
import type { CalendarEvent, RosterEntry } from '../services/vpdive';
import type { OutingLock } from '../services/appApi';

export type SaveState = 'saved' | 'pending' | 'saving' | 'error' | 'conflict';

/**
 * Brouillon d'une fiche, gardé sur l'appareil tant qu'il n'est pas enregistré :
 * une session expirée ou un serveur injoignable ne fait plus perdre la saisie.
 */
export interface Draft {
  doc: OutingDoc;
  /** Révision sur laquelle la saisie s'appuie : si la fiche a changé depuis, l'enregistrer fait un conflit. */
  baseRev: number;
  at: string;
  by: string;
}

/**
 * Le serveur de l'appli pour cette sortie et cet éditeur. Une erreur HTTP porte
 * `status` et `body` (AppApiError) : 409 `{ doc }`, 423 `{ lock }`, `{ retry }`.
 */
export interface OutingStore {
  /** La liste des inscrits, la fiche enregistrée et qui la tient. */
  load(): Promise<{ roster: RosterEntry[]; doc: OutingDoc | null; lock: OutingLock | null }>;
  read(): Promise<{ doc: OutingDoc | null; lock: OutingLock | null }>;
  save(doc: OutingDoc, baseRev: number): Promise<OutingDoc>;
  lease(op: 'acquire' | 'renew' | 'release', opts?: { force?: boolean; keepalive?: boolean }): Promise<{ lock: OutingLock | null; rev?: number }>;
}

/** Le brouillon de cette sortie sur l'appareil. */
export interface DraftStore {
  read(): Draft | null;
  write(draft: Draft): void;
  forget(): void;
}

export interface Clock {
  now(): Date;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface OutingState {
  /** null tant que la sortie n'est pas chargée. */
  doc: OutingDoc | null;
  roster: RosterEntry[] | null;
  /** Qui modifie la fiche ; `mine` : cet éditeur. */
  lock: OutingLock | null;
  saveState: SaveState;
  /** La version de l'autre, en conflit (saveState 'conflict') ; null si le serveur ne l'a pas donnée. */
  conflict: OutingDoc | null;
  /** Saisie non enregistrée trouvée sur l'appareil, proposée à la reprise. */
  draftOffer: Draft | null;
  /** Message passager : action ignorée, main perdue… (effacé au bout de 8 s). */
  notice: string | null;
  loadError: string | null;
  /** Retirés des palanquées au chargement : désinscrits, ou passés en liste d'attente. */
  departed: { gone: string[]; waitlisted: string[] };
  /** Compte des chargements complets : l'écran revient alors à la première plongée. */
  loads: number;
}

export interface OutingSession {
  getState(): OutingState;
  subscribe(listener: () => void): () => void;
  /** Lit la liste et la fiche (ouverture, « Réessayer »). Ouvrir une fiche ne l'enregistre pas. */
  load(): Promise<void>;
  /** Modifie la fiche ; ignoré (avec un message) si un autre tient la main ou si un conflit attend. */
  edit(fn: (d: OutingDoc) => OutingDoc): void;
  /** Modifie la plongée affichée ; la première si `diveId` n'est plus dans la fiche. */
  editDive(diveId: string | null, fn: (d: Dive) => Dive): void;
  /** Liste des inscrits relue après une écriture dans VPDive. */
  setRoster(roster: RosterEntry[]): void;
  /** Enregistre ce qui reste (« réessayer »). */
  flush(): Promise<void>;
  /** Enregistre ce qui reste et dit si tout est enregistré. */
  close(): Promise<'saved' | 'unsaved'>;
  /** Avant d'écrire dans VPDive au nom de la fiche : prend la main, ou lève une erreur à montrer. */
  holdLease(): Promise<void>;
  /** « Prendre la main ici » : la reprendre à soi-même, tenue sur un autre appareil. */
  takeOver(): Promise<void>;
  resumeDraft(): Promise<void>;
  dropDraft(): void;
  /** Conflit : charger la version de l'autre. */
  keepTheirs(): Promise<void>;
  /** Conflit : enregistrer ma version par-dessus la sienne. */
  overwrite(): Promise<void>;
  dismissNotice(): void;
  dismissDeparted(): void;
  /** L'onglet devient visible ou caché. */
  visibilityChanged(): void;
  /** La page se ferme : la main est rendue (requête qui survit à la page). */
  pageHide(): void;
  /** Démarre le renouvellement de la main et la relecture ; `dispose` les arrête. */
  start(): void;
  /** Sortie quittée : ce qui reste part, puis la main est rendue. */
  dispose(): void;
}

export interface OutingSessionDeps {
  event: CalendarEvent;
  clubName: string;
  /** Nom de l'éditeur, pour les brouillons. */
  me: string;
  store: OutingStore;
  drafts: DraftStore;
  clock: Clock;
  /** L'onglet est visible : la main ne se renouvelle et la fiche ne se relit qu'alors. */
  visible(): boolean;
  /** Session VPDive expirée : traitée par l'appli (true), rien d'autre à faire ici. */
  sessionLost(e: unknown): boolean;
}

type LeaseResult = 'ok' | 'taken' | 'failed';

/** Le bail est renouvelé toutes les 30 s (il dure 2 min) ; sans la main, la fiche est relue toutes les 20 s. */
const RENEW_MS = 30_000;
const POLL_MS = 20_000;
const NOTICE_MS = 8_000;

const httpError = (e: unknown, status: number) => !!e && typeof e === 'object' && (e as { status?: unknown }).status === status;
const bodyOf = (e: unknown) =>
  (e && typeof e === 'object' && 'status' in e ? (e as { body?: unknown }).body : null) as { doc?: OutingDoc; lock?: OutingLock; retry?: boolean } | null;

export function createOutingSession(deps: OutingSessionDeps): OutingSession {
  const { event, clubName, me, store, drafts, clock } = deps;
  let s: OutingState = {
    doc: null,
    roster: null,
    lock: null,
    saveState: 'saved',
    conflict: null,
    draftOffer: null,
    notice: null,
    loadError: null,
    departed: { gone: [], waitlisted: [] },
    loads: 0,
  };
  const listeners = new Set<() => void>();
  /** La dernière version du serveur, rapprochée de la liste : ce qu'on retrouve si une saisie est refusée. */
  let baseDoc: OutingDoc | null = null;
  let rev = 0;
  let timer: unknown;
  let noticeTimer: unknown;
  let periodic: unknown;
  let mode: 'renew' | 'poll' | null = null;
  let running = false;
  let inFlight: Promise<void> | null = null;
  let acquiring: Promise<LeaseResult> | null = null;

  const set = (patch: Partial<OutingState>) => {
    const before = s;
    s = { ...s, ...patch };
    if (s.notice !== before.notice) {
      clock.clearTimeout(noticeTimer);
      if (s.notice) noticeTimer = clock.setTimeout(() => set({ notice: null }), NOTICE_MS);
    }
    rearm();
    for (const l of listeners) l();
  };

  /** Avec la main : la renouveler ; sans : relire la fiche, pour voir les changements de celui qui la tient. */
  const rearm = () => {
    const next = !running ? null : s.lock?.mine ? 'renew' : s.doc ? 'poll' : null;
    if (next === mode) return;
    mode = next;
    clock.clearTimeout(periodic);
    if (!next) return;
    const loop = () => {
      periodic = clock.setTimeout(() => {
        loop();
        if (next === 'renew') void renew();
        else if (deps.visible()) void refresh();
      }, next === 'renew' ? RENEW_MS : POLL_MS);
    };
    loop();
  };

  const readDraft = (): Draft | null => {
    const draft = drafts.read();
    // Ses palanquées relues à la forme actuelle : il peut dater d'avant un changement de la fiche.
    return draft && { ...draft, doc: normalizePlans(draft.doc) };
  };

  /** Version enregistrée (ou fiche neuve) rapprochée des inscrits du jour : les désinscrits en sortent, un membre ajouté qui s'est inscrit devient l'inscrit VPDive. */
  const derive = (saved: OutingDoc | null, r: RosterEntry[]) => {
    const base = saved ? adoptRegistrations(normalizeOuting(saved, event), r) : null;
    const sync = base ? syncWithRoster(base, withGuests(r, base)) : null;
    return { doc: sync?.doc ?? newOuting(event, r, clubName), gone: sync?.departed ?? [], waitlisted: sync?.waitlisted ?? [] };
  };

  const load = async () => {
    if (s.loadError) set({ loadError: null });
    try {
      const res = await store.load();
      const v = derive(res.doc, res.roster);
      rev = res.doc?.rev ?? 0;
      baseDoc = v.doc;
      let draftOffer = s.draftOffer;
      const draft = readDraft();
      if (draft && draft.by === me) {
        // Déjà enregistrée telle quelle (la page s'est fermée juste après) : rien à proposer.
        if (res.doc && sameContent(draft.doc, normalizePlans(res.doc))) drafts.forget();
        else draftOffer = draft;
      }
      set({ doc: v.doc, roster: res.roster, lock: res.lock, saveState: 'saved', departed: { gone: v.gone, waitlisted: v.waitlisted }, draftOffer, loads: s.loads + 1 });
    } catch (e) {
      if (deps.sessionLost(e)) return;
      set({ loadError: message(e) });
    }
  };

  /** Relit la fiche enregistrée et qui la tient ; la remplace à l'écran si rien n'est en attente ici. */
  const refresh = async () => {
    try {
      const res = await store.read();
      set({ lock: res.lock });
      const r = s.roster;
      if (!r || s.saveState !== 'saved' || inFlight || (res.doc?.rev ?? 0) === rev) return;
      const v = derive(res.doc, r);
      rev = res.doc?.rev ?? 0;
      baseDoc = v.doc;
      set({ doc: v.doc });
    } catch (e) {
      // Réseau : on relira au prochain tour.
      deps.sessionLost(e);
    }
  };

  /** Revient à la version du serveur (saisie refusée) ; ce qui n'était pas enregistré reste en brouillon si `keepDraft`. */
  const backToServer = (notice: string, keepDraft: boolean) => {
    clock.clearTimeout(timer);
    if (!keepDraft) drafts.forget();
    set({ ...(keepDraft ? { draftOffer: readDraft() } : {}), ...(baseDoc ? { doc: baseDoc } : {}), saveState: 'saved', notice });
    void refresh();
  };

  const takenBy = () => s.lock?.name ?? 'Quelqu’un';
  const lostLease = () => `${takenBy()} a pris la main : vos dernières modifications ne sont pas enregistrées. Elles restent en brouillon sur cet appareil.`;

  /** Prend la main si on ne l'a pas : 'taken' si un autre la tient, 'failed' si le serveur n'a pas répondu. */
  const ensureLease = (force = false): Promise<LeaseResult> => {
    if (s.lock?.mine && !force) return Promise.resolve('ok');
    if (acquiring) return acquiring;
    acquiring = (async (): Promise<LeaseResult> => {
      try {
        const res = await store.lease('acquire', { force });
        set({ lock: res.lock });
        return 'ok';
      } catch (e) {
        if (deps.sessionLost(e)) return 'failed';
        if (httpError(e, 423)) {
          set({ lock: bodyOf(e)?.lock ?? null });
          return 'taken';
        }
        return 'failed';
      } finally {
        acquiring = null;
      }
    })();
    return acquiring;
  };

  /** Enregistre la dernière version, une sauvegarde à la fois, après avoir pris la main. */
  const flush = async (): Promise<void> => {
    clock.clearTimeout(timer);
    while (inFlight) await inFlight;
    if (!s.doc || s.saveState === 'saved' || s.saveState === 'conflict') return;
    // Tout se passe dans inFlight (posé sans attendre) : deux appels ne peuvent pas enregistrer en même temps.
    inFlight = (async () => {
      const lease = await ensureLease();
      if (lease === 'taken') return backToServer(`Modification non enregistrée : ${takenBy()} a commencé à modifier cette fiche juste avant vous.`, false);
      if (lease === 'failed') return set({ saveState: 'error' });
      const d = s.doc!;
      set({ saveState: 'saving' });
      try {
        const saved = await store.save(d, rev);
        rev = saved.rev ?? rev + 1;
        const unchanged = s.doc === d;
        // La version du serveur fait foi : c'est lui qui pose qui a validé, désinscrit, commenté, et quand.
        baseDoc = saved;
        if (unchanged) drafts.forget();
        set({
          doc: unchanged ? saved : { ...s.doc!, rev: saved.rev, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy },
          saveState: unchanged ? 'saved' : 'pending',
        });
      } catch (e) {
        if (deps.sessionLost(e)) return set({ saveState: 'error' });
        const body = bodyOf(e);
        if (httpError(e, 409)) set({ conflict: body?.doc ?? null, saveState: 'conflict' });
        else if (httpError(e, 423)) {
          set({ lock: body?.lock ?? null });
          backToServer(lostLease(), true);
        } else {
          set({ saveState: 'error' });
          // Un autre enregistrement de la sortie était en cours : on réessaie de soi-même.
          if (body?.retry) timer = clock.setTimeout(() => void flush(), 1500);
        }
      }
    })();
    await inFlight;
    inFlight = null;
    if (s.saveState === 'pending') timer = clock.setTimeout(() => void flush(), 800);
  };

  const renew = async () => {
    if (!deps.visible()) return;
    try {
      const res = await store.lease('renew');
      set({ lock: res.lock });
      // Quelqu'un a enregistré pendant que l'onglet était caché : on recharge sa version.
      if ((res.rev ?? 0) !== rev && s.saveState === 'saved') void refresh();
    } catch (e) {
      if (deps.sessionLost(e)) return;
      if (!httpError(e, 423)) return;
      set({ lock: bodyOf(e)?.lock ?? null });
      if (s.saveState === 'saved') {
        set({ notice: `${takenBy()} a pris la main pendant votre absence.` });
        void refresh();
      } else backToServer(lostLease(), true);
    }
  };

  const release = (keepalive: boolean) => {
    if (!s.lock?.mine) return;
    // Sans prévenir l'écran : la sortie est quittée ou la page se ferme.
    s = { ...s, lock: null };
    void store.lease('release', { keepalive }).catch(() => undefined);
  };

  const edit = (fn: (d: OutingDoc) => OutingDoc) => {
    const current = s.doc;
    if (!current) return;
    if (s.lock && !s.lock.mine) return set({ notice: `Modification ignorée : ${s.lock.name} modifie cette fiche.` });
    if (s.saveState === 'conflict') return set({ notice: 'Modification ignorée : choisissez d’abord quelle version garder (bandeau en haut).' });
    // Contrôle continu : un plongeur décoché de « Qui plonge ? » quitte aussitôt les palanquées.
    const changed = fn(current);
    const r = s.roster;
    const next = r ? syncWithRoster(changed, withGuests(r, changed)).doc : changed;
    // Écrit à chaque geste : une saisie proposée en reprise et pas reprise est alors remplacée.
    drafts.write({ doc: next, baseRev: rev, at: clock.now().toISOString(), by: me });
    set({ doc: next, draftOffer: null, saveState: 'pending' });
    clock.clearTimeout(timer);
    // Premier geste sans la main : on la demande tout de suite, pour dire au plus vite si quelqu'un l'a prise.
    timer = clock.setTimeout(() => void flush(), s.lock?.mine ? 1000 : 0);
  };

  return {
    getState: () => s,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    load,
    edit,
    editDive: (diveId, fn) =>
      edit((d) => {
        const target = d.dives.some((x) => x.id === diveId) ? diveId : d.dives[0]?.id;
        // Ses fiches et commentaires sans palanquée (palanquées refaites) s'en vont.
        return { ...d, dives: d.dives.map((x) => (x.id === target ? pruneOrphans(fn(x)) : x)) };
      }),
    setRoster: (roster) => set({ roster }),
    flush,
    async close() {
      await flush();
      return s.saveState === 'saved' ? 'saved' : 'unsaved';
    },
    async holdLease() {
      const lease = await ensureLease();
      if (lease === 'taken') throw new Error(`${takenBy()} modifie cette fiche : action annulée.`);
      if (lease === 'failed') throw new Error('Serveur de l’appli injoignable : réessayez.');
    },
    async takeOver() {
      if ((await ensureLease(true)) === 'ok') await refresh();
      else set({ notice: 'Impossible de prendre la main : réessayez.' });
    },
    /** Il faut la main ; si la fiche a changé depuis, l'enregistrement fera un conflit à trancher. */
    async resumeDraft() {
      const draft = s.draftOffer;
      if (!draft) return;
      const lease = await ensureLease();
      if (lease !== 'ok') return set({ notice: lease === 'taken' ? `Impossible de reprendre la saisie : ${takenBy()} modifie cette fiche.` : 'Serveur de l’appli injoignable : réessayez.' });
      const r = s.roster;
      rev = draft.baseRev;
      set({ draftOffer: null, doc: r ? syncWithRoster(draft.doc, withGuests(r, draft.doc)).doc : draft.doc, saveState: 'pending' });
      void flush();
    },
    dropDraft() {
      drafts.forget();
      set({ draftOffer: null });
    },
    async keepTheirs() {
      const theirs = s.conflict;
      drafts.forget();
      if (!theirs) {
        set({ conflict: null, saveState: 'saved' });
        return load();
      }
      const v = s.roster ? derive(theirs, s.roster).doc : theirs;
      rev = theirs.rev ?? 0;
      baseDoc = v;
      set({ conflict: null, doc: v, saveState: 'saved' });
    },
    async overwrite() {
      // Ma version, enregistrée par-dessus la sienne : on part de sa révision.
      rev = s.conflict?.rev ?? rev;
      set({ conflict: null, saveState: 'pending' });
      await flush();
    },
    dismissNotice: () => set({ notice: null }),
    dismissDeparted: () => set({ departed: { gone: [], waitlisted: [] } }),
    visibilityChanged() {
      // Avec la main : en revenant, la renouveler ; en partant, ce qui reste part.
      if (mode === 'renew') void (deps.visible() ? renew() : flush());
      else if (mode === 'poll' && deps.visible()) void refresh();
    },
    pageHide: () => release(true),
    start() {
      running = true;
      rearm();
    },
    dispose() {
      running = false;
      rearm();
      clock.clearTimeout(noticeTimer);
      void flush().finally(() => release(false));
    },
  };
}
