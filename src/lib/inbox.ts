import type { ChatPort } from './chatSession';
import type { ChatMember, ChatSummary, ChatThread } from './vpdiveChat';
import type { GroupSummary, ThreadMessage } from '../services/communityApi';

/**
 * La Messagerie unifiée : les groupes hébergés par Gabian (le fil de chaque projet
 * dont on est membre) au-dessus des conversations VPDive. Un groupe prend la forme
 * d'une conversation de groupe, sous un id à part (« gabian:<projet> »).
 */
export const GABIAN_PREFIX = 'gabian:';

export const isGabianGroup = (id: string) => id.startsWith(GABIAN_PREFIX);
export const projectIdOf = (id: string) => id.slice(GABIAN_PREFIX.length);

export function groupChat(g: GroupSummary): ChatSummary {
  return {
    id: `${GABIAN_PREFIX}${g.id}`,
    kind: 'group',
    title: g.name,
    members: g.members.map((m) => ({ uct: m.uct, name: m.name, picture: '' })),
    last: g.last && { id: '', from: g.last.by.uct, text: g.last.text, at: g.last.at },
    unread: g.unread > 0,
    unreadCount: g.unread,
    updatedAt: g.last?.at ?? g.at,
  };
}

/** Dernière activité : le dernier message, à défaut la date de la conversation. */
const activity = (c: ChatSummary) => Date.parse(c.last?.at || c.updatedAt) || 0;
const byActivity = (list: ChatSummary[]) => [...list].sort((a, b) => activity(b) - activity(a));

export function mergeInbox(groups: GroupSummary[], chats: ChatSummary[]): { groups: ChatSummary[]; chats: ChatSummary[] } {
  return { groups: byActivity(groups.map(groupChat)), chats: byActivity(chats) };
}

/** Le fil d'un projet côté serveur (services/communityApi) : chaque écriture rend tout le fil. */
export interface ThreadApi {
  /** read : le serveur marque le fil lu pour l'appelant (sur tous ses appareils). */
  thread(id: string, read?: boolean): Promise<ThreadMessage[]>;
  post(id: string, text: string): Promise<ThreadMessage[]>;
  unpost(id: string, message: string): Promise<ThreadMessage[]>;
  edit(id: string, message: string, text: string): Promise<ThreadMessage[]>;
}

/**
 * Les groupes Gabian derrière le port de la conversation ouverte, au format des
 * conversations VPDive. `find` rend le groupe listé (nom, membres).
 */
export function gabianGroups(api: ThreadApi, find: (projectId: string) => GroupSummary | undefined): ChatPort<ChatThread> {
  const toThread = (id: string, list: ThreadMessage[]): ChatThread => {
    const g = find(projectIdOf(id));
    const base = g ? groupChat(g) : { id, kind: 'group' as const, title: '', members: [], last: null, unread: false, updatedAt: '' };
    // Un auteur qui a quitté le groupe garde son nom dans le fil.
    const members: ChatMember[] = [...base.members];
    for (const m of list) if (!members.some((x) => x.uct === m.by.uct)) members.push({ uct: m.by.uct, name: m.by.name, picture: '' });
    const messages = list.map((m) => ({ id: m.id, from: m.by.uct, text: m.text, at: m.at, edited: m.edited }));
    return { ...base, members, messages, last: messages.at(-1) ?? null, canRespond: true };
  };
  return {
    // Ouvert ou relu pendant qu'il est ouvert : le groupe est lu.
    read: async (id) => toThread(id, await api.thread(projectIdOf(id), true)),
    send: async (id, text) => ({ id, thread: toThread(id, await api.post(projectIdOf(id), text)) }),
    remove: async (id, messageId) => toThread(id, await api.unpost(projectIdOf(id), messageId)),
    edit: async (id, messageId, text) => toThread(id, await api.edit(projectIdOf(id), messageId, text)),
  };
}

/** Un seul port pour la Messagerie : chaque conversation va à sa messagerie, d'après son id. */
export function inboxPort(groups: ChatPort<ChatThread>, vpdive: ChatPort<ChatThread>): ChatPort<ChatThread> {
  const to = (id: string) => (isGabianGroup(id) ? groups : vpdive);
  return {
    read: (id) => to(id).read(id),
    send: (id, text) => to(id).send(id, text),
    remove: async (id, messageId) => {
      const remove = to(id).remove;
      if (!remove) throw new Error('Ce message ne peut pas être supprimé ici.');
      return remove(id, messageId);
    },
    edit: async (id, messageId, text) => {
      const edit = to(id).edit;
      if (!edit) throw new Error('Ce message ne peut pas être modifié ici.');
      return edit(id, messageId, text);
    },
    isDraft: (id) => !!to(id).isDraft?.(id),
  };
}
