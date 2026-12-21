import { pictureUrl, vpdive } from './vpdive';
import { wait } from '../lib/wait';
import type { ChatPort } from '../lib/chatSession';
import {
  mergeConversations,
  nextPage,
  oldestShown,
  parseConversations,
  parseThread,
  parseGroupThread,
  GROUP_PREFIX,
  reachesCutoff,
  unreadCount,
  type ChatMember,
  type ChatSummary,
  type ChatThread,
} from '../lib/vpdiveChat';

export type { ChatMember, ChatMessage, ChatSummary, ChatThread } from '../lib/vpdiveChat';

/**
 * Messagerie de l'appli = celle de VPDive : mêmes conversations, mêmes messages,
 * de part et d'autre. Une nouvelle conversation n'existe chez VPDive qu'au premier
 * message : d'ici là, c'est un brouillon (« new:<socket utilisateur> »).
 *
 * Une seule source pour la liste et la pastille : la liste relue par l'écran
 * Messagerie sert aussi à compter les non-lus tant qu'elle est récente, la
 * pastille ne relit donc pas VPDive pendant que l'écran est ouvert.
 */
type Me = { uct: string; name: string; picture: string };

const NEW = 'new:';
/** Pages lues au plus pour remonter jusqu'à la limite (garde-fou si VPDive pagine autrement que prévu). */
const MAX_PAGES = 10;
/** Âge au-delà duquel la liste ne suffit plus pour la pastille (l'écran la relit toutes les 20 s). */
const LIST_FRESH_MS = 45_000;

const drafts = new Map<string, ChatThread>();
let lastList: ChatSummary[] = [];
/** Moment de la dernière lecture de la liste ; 0 : jamais lue. */
let listAt = 0;
/** Session (jeton) pour laquelle la liste a été lue : un autre compte connecté ensuite ne la voit pas. */
let listSession = '';
const sessionToken = () => vpdive.getSession()?.token ?? '';
/** La liste connue, si elle appartient à la session en cours. */
const ownList = () => (listSession === sessionToken() ? lastList : []);
const meMember = (me: Me): ChatMember => ({ uct: me.uct, name: me.name, picture: me.picture });

/**
 * Pages de la liste, depuis la plus récente, jusqu'à la première conversation
 * antérieure au 1er janvier de l'année précédente (les plus anciennes ne sont pas montrées).
 */
async function readPages(me: ChatMember, cutoff: string, maxPages: number): Promise<ChatSummary[][]> {
  const pages: ChatSummary[][] = [];
  const seen = new Set<string>();
  let page = 0;
  for (let i = 0; i < maxPages; i++) {
    const body = await vpdive.messageList(page);
    const list = parseConversations(body, me, pictureUrl);
    const fresh = list.filter((c) => !seen.has(c.id));
    // Page déjà vue (VPDive ignore la page demandée) : on s'arrête là.
    if (i > 0 && fresh.length === 0) break;
    list.forEach((c) => seen.add(c.id));
    pages.push(list);
    if (reachesCutoff(list, cutoff)) break;
    const next = nextPage(body);
    if (next === null || next <= page) break;
    page = next;
  }
  return pages;
}

export const messaging = {
  /**
   * Conversations à deux. `quick` : la première page seulement, fusionnée avec la
   * liste déjà connue (relectures régulières) ; sinon toutes les pages jusqu'à la limite.
   */
  async chats(me: Me, opts: { quick?: boolean } = {}): Promise<ChatSummary[]> {
    const cutoff = oldestShown(new Date());
    const known = ownList();
    const quick = !!opts.quick && listAt > 0 && known.length > 0;
    const session = sessionToken();
    const pages = await readPages(meMember(me), cutoff, quick ? 1 : MAX_PAGES);
    lastList = mergeConversations(quick ? [...pages, known] : pages, cutoff);
    listAt = Date.now();
    listSession = session;
    return lastList;
  },

  async chat(id: string, me: Me): Promise<ChatThread> {
    const draft = drafts.get(id);
    if (draft) return draft;
    if (id.startsWith(GROUP_PREFIX)) {
      const token = id.slice(GROUP_PREFIX.length);
      const [body, members] = await Promise.all([vpdive.messageThread(token, 'group'), vpdive.messageGroupMembers(token)]);
      return parseGroupThread(body, members, meMember(me), pictureUrl);
    }
    const thread = parseThread(await vpdive.messageThread(id), meMember(me), pictureUrl, ownList().find((c) => c.id === id) ?? null);
    // Le fil dit qui a écrit le dernier message, et l'ouvrir le marque lu.
    lastList = lastList.map((c) => (c.id === id ? { ...c, unread: false, last: thread.last ?? c.last } : c));
    return thread;
  },

  /** Conversation de groupe (section VPDive), pour l'ouvrir depuis un groupe de travail. */
  group(token: string, title: string, me: Me): ChatSummary {
    return { id: `${GROUP_PREFIX}${token}`, kind: 'group', title, members: [meMember(me)], last: null, unread: false, updatedAt: '' };
  },

  /** Sections VPDive dont on fait partie (jeton, nom), pour relier un groupe de travail. */
  async sections(): Promise<{ token: string; name: string }[]> {
    const body = (await vpdive.messageGroups()) as { data?: { items?: unknown } };
    const items = Array.isArray(body?.data?.items) ? (body.data.items as Record<string, unknown>[]) : [];
    return items.flatMap((g) => (typeof g.token === 'string' && typeof g.name === 'string' ? [{ token: g.token, name: g.name }] : []));
  },

  /** Brouillon de conversation avec une personne (socket utilisateur VPDive) ; la conversation existante si elle est connue. */
  draft(person: ChatMember, me: Me): ChatSummary {
    const existing = ownList().find((c) => c.members.some((m) => m.uct === person.uct));
    if (existing) return existing;
    const thread: ChatThread = {
      id: `${NEW}${person.uct}`,
      kind: 'direct',
      title: person.name,
      members: [person, meMember(me)],
      last: null,
      unread: false,
      updatedAt: new Date().toISOString(),
      messages: [],
      canRespond: true,
    };
    drafts.set(thread.id, thread);
    return thread;
  },

  /**
   * Envoie ; renvoie l'identifiant de la conversation (le vrai, si c'était un
   * brouillon). null : message envoyé, mais VPDive ne liste pas encore la
   * nouvelle conversation (relue une seconde fois après 1 s).
   */
  async send(id: string, text: string, me: Me): Promise<string | null> {
    if (id.startsWith(GROUP_PREFIX)) {
      await vpdive.messageReply(id.slice(GROUP_PREFIX.length), text, 'group');
      return id;
    }
    if (!id.startsWith(NEW)) {
      await vpdive.messageReply(id, text);
      return id;
    }
    const socket = id.slice(NEW.length);
    await vpdive.messageStart([socket], text);
    drafts.delete(id);
    const find = (list: ChatSummary[]) => list.find((c) => c.members.some((m) => m.uct === socket))?.id ?? null;
    // Le message est parti : un échec de la relecture ne doit pas le faire renvoyer (null = envoyé, pas encore listé).
    try {
      // La nouvelle conversation est la plus récente : la première page suffit.
      const found = find(await messaging.chats(me, { quick: true }));
      if (found) return found;
      await wait(1000);
      return find(await messaging.chats(me, { quick: true }));
    } catch {
      return null;
    }
  },

  /** Conversations non lues (pastille de l'onglet) : d'après la liste si elle est récente, sinon demandé à VPDive. */
  async unread(): Promise<number> {
    if (listAt > 0 && Date.now() - listAt < LIST_FRESH_MS && listSession === sessionToken()) return lastList.filter((c) => c.unread).length;
    return unreadCount(await vpdive.messageNotifications());
  },

  /** Écrit à un membre repéré par son jeton d'adhésion (relances de la Documentation). */
  async writeTo(uct: string, text: string): Promise<void> {
    await vpdive.messageStart([await vpdive.socketOf(uct)], text);
  },

  /** Socket de messagerie d'un membre de l'annuaire, par son nom (nouvelle conversation). */
  recipient(name: string): Promise<string> {
    return vpdive.recipientSocket(name);
  },
};

/** La messagerie VPDive derrière le port de la conversation ouverte (lib/chatSession). */
export const vpdiveChat = (me: Me): ChatPort<ChatThread> => ({
  read: (id) => messaging.chat(id, me),
  async send(id, text) {
    const real = await messaging.send(id, text, me);
    return real === null ? null : { id: real };
  },
  // Un brouillon n'existe chez VPDive qu'au premier message.
  isDraft: (id) => id.startsWith(NEW),
});
