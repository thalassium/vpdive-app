import type { GroupSummary, Person } from '../services/communityApi';

/**
 * La boîte des groupes : la liste des groupes Gabian du membre (projets et groupes
 * libres), une seule fois pour toute l'appli. La Messagerie, la pastille de l'onglet,
 * la tuile Discussions et le fil d'un projet la lisent et la préviennent quand un fil
 * est lu : une lecture faite n'importe où se voit partout.
 *
 * Les marques locales (groupe ouvert, fil lu, sourdine en cours d'envoi) survivent à
 * une relecture partie avant elles : le serveur rattrape à la relecture suivante.
 */
export interface GroupsPort {
  myGroups(): Promise<GroupSummary[]>;
  mute(id: string, muted: boolean): Promise<unknown>;
  /** Un groupe de discussion ; rend son id. */
  createChat(name: string, members: Person[]): Promise<string>;
  change(c: GroupChange): Promise<unknown>;
}

/** Ce qu'un membre fait d'un groupe depuis la Messagerie (le serveur vérifie qui en a le droit). */
export type GroupChange =
  | { op: 'add'; id: string; member: Person }
  | { op: 'rename'; id: string; name: string }
  | { op: 'leave' | 'delete'; id: string };

export interface GroupInboxState {
  /** null : jamais lue (ou vidée à la déconnexion). */
  groups: GroupSummary[] | null;
  /** Échec de la dernière relecture ; la liste d'avant reste. */
  error: unknown;
}

type Last = GroupSummary['last'];

/** Relue au plus une fois par minute, sauf relecture forcée. */
export const GROUPS_FRESH_MS = 55_000;

/** Non-lus des groupes pour la pastille : un groupe en sourdine n'y compte pas. */
export const badgeUnread = (groups: GroupSummary[] | null) => (groups ?? []).reduce((n, g) => n + (g.muted ? 0 : g.unread), 0);

export function createGroupInbox(port: GroupsPort, now: () => number = Date.now) {
  let state: GroupInboxState = { groups: null, error: null };
  const listeners = new Set<() => void>();
  let fetchedAt = -Infinity;
  let inflight: Promise<void> | null = null;
  /** Chaque relecture porte un numéro : seule la dernière partie s'applique. */
  let seq = 0;
  /** Vidée à la déconnexion : une relecture d'avant ne réécrit rien. */
  let epoch = 0;
  let openId: string | null = null;
  /** Ordre des événements : une lecture et une relecture de la même milliseconde restent distinctes. */
  let clock = 0;
  /** Fils lus ici, par moment : une relecture partie avant ne les remet pas en non-lus. */
  const readAt = new Map<string, number>();
  /** Sourdines envoyées, pas encore confirmées. */
  const pendingMute = new Map<string, boolean>();

  const emit = () => listeners.forEach((l) => l());
  const set = (next: Partial<GroupInboxState>) => {
    state = { ...state, ...next };
    emit();
  };
  const patch = (id: string, change: (g: GroupSummary) => GroupSummary) =>
    state.groups && set({ groups: state.groups.map((g) => (g.id === id ? change(g) : g)) });
  const withMute = (g: GroupSummary, on: boolean): GroupSummary => {
    const { muted: _, ...rest } = g;
    return on ? { ...rest, muted: true } : rest;
  };

  /** Une liste du serveur, corrigée de ce qui a changé ici depuis le départ de la demande. */
  const settle = (list: GroupSummary[], startedAt: number) =>
    list.map((g) => {
      let out = g;
      if (g.id === openId || (readAt.get(g.id) ?? -Infinity) > startedAt) out = { ...out, unread: 0 };
      const m = pendingMute.get(g.id);
      if (m !== undefined) out = withMute(out, m);
      return out;
    });

  const load = () => {
    const mine = ++seq;
    const at = now();
    const started = ++clock;
    const era = epoch;
    const run = port.myGroups().then(
      (list) => {
        if (era !== epoch || mine !== seq) return;
        fetchedAt = at;
        set({ groups: settle(list, started), error: null });
      },
      (e: unknown) => {
        if (era === epoch && mine === seq) set({ error: e });
      },
    );
    const p: Promise<void> = run.finally(() => {
      if (inflight === p) inflight = null;
    });
    inflight = p;
    return p;
  };

  return {
    getState: () => state,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },

    /** Relit si la liste a plus d'une minute ; `force` : relit quand même (groupe créé, quitté…). */
    refresh({ force = false } = {}): Promise<void> {
      if (!force && inflight) return inflight;
      if (!force && state.groups && now() - fetchedAt < GROUPS_FRESH_MS) return Promise.resolve();
      return load();
    },

    /** Le groupe ouvert dans la Messagerie (null : aucun) : il reste lu tant qu'il est ouvert. */
    setOpen(id: string | null) {
      openId = id;
      if (id) this.markRead(id);
    },

    /** Fil lu (Messagerie ou Engagement) : plus de non-lus pour ce groupe, sans relire le serveur. */
    markRead(id: string) {
      readAt.set(id, ++clock);
      const g = state.groups?.find((x) => x.id === id);
      if (g && g.unread) patch(id, (x) => ({ ...x, unread: 0 }));
    },

    /** Aperçu du dernier message, d'après le fil ouvert. */
    setLast(id: string, last: Last) {
      patch(id, (g) => ({ ...g, last }));
    },

    /** Sourdine tout de suite à l'écran ; revient en arrière si le serveur refuse. */
    async setMuted(id: string, on: boolean): Promise<void> {
      const before = state.groups?.find((g) => g.id === id)?.muted === true;
      pendingMute.set(id, on);
      patch(id, (g) => withMute(g, on));
      try {
        await port.mute(id, on);
      } catch (e) {
        patch(id, (g) => withMute(g, before));
        throw e;
      } finally {
        pendingMute.delete(id);
      }
    },

    /** Le groupe de cet id ; inconnu (ajouté à l'instant, liste d'avant), relue une fois avant de renoncer. */
    async find(id: string): Promise<GroupSummary | undefined> {
      const known = () => state.groups?.find((g) => g.id === id);
      if (state.groups === null) await this.refresh();
      if (!known()) await this.refresh({ force: true });
      return known();
    },

    /** Crée un groupe de discussion ; rend le groupe une fois la liste relue (undefined : relecture échouée). */
    async create(name: string, members: Person[]): Promise<GroupSummary | undefined> {
      const id = await port.createChat(name, members);
      await load();
      return state.groups?.find((g) => g.id === id);
    },

    /**
     * Une action sur un groupe : une fois acceptée par le serveur, elle se voit tout de suite
     * (nom, membres, groupe retiré avec ses non-lus), puis la liste est relue pour le reste.
     * Refusée : rien ne change, l'erreur remonte.
     */
    async change(c: GroupChange): Promise<void> {
      await port.change(c);
      if (c.op === 'leave' || c.op === 'delete') {
        if (state.groups) set({ groups: state.groups.filter((g) => g.id !== c.id) });
      } else if (c.op === 'rename') {
        const name = c.name.trim();
        patch(c.id, (g) => ({ ...g, name }));
      } else if (c.op === 'add') {
        const { member } = c;
        patch(c.id, (g) => (g.members.some((m) => m.uct === member.uct) ? g : { ...g, members: [...g.members, member] }));
      }
      void load();
    },

    /** Déconnexion : rien du membre précédent ne reste, même un instant. */
    reset() {
      epoch++;
      seq++;
      inflight = null;
      fetchedAt = -Infinity;
      openId = null;
      readAt.clear();
      pendingMute.clear();
      set({ groups: null, error: null });
    },
  };
}
