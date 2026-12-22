/**
 * Messagerie VPDive (/api/messaging/…) lue dans le format de l'écran Messagerie.
 *
 * Formes relevées sur VPDive (décembre 2026, nouvelle messagerie) :
 *  - liste (/discussions?page=N) : { data: { items: [conversation], next_page } }
 *    où conversation = { token, socket (l'autre), name, avatar, preview, timestamp,
 *    read, from_me, mode, … } ; next_page vaut null à la dernière page ;
 *  - fil (/conversation/discussion/{jeton}) : { data: { token, title, avatar, socket,
 *    can_respond, is_close, items: [{ kind: 'message', token, own, text, timestamp,
 *    deleted, files }], older_page } }, les derniers messages ;
 *  - compteurs (/counters) : { data: { messages, groups } }.
 *
 * Les autres personnes sont repérées par leur socket utilisateur VPDive ; « moi »
 * garde l'identifiant que l'écran connaît (me.uct).
 */

export interface ChatMember {
  /** Socket utilisateur VPDive de l'autre personne ; me.uct pour moi. */
  uct: string;
  name: string;
  picture: string;
}
export interface ChatMessage {
  id: string;
  from: string;
  text: string;
  at: string;
  /** Modifié par son auteur après l'envoi (groupes Gabian). */
  edited?: true;
}
export interface ChatSummary {
  id: string;
  kind: 'direct' | 'group';
  title: string;
  members: ChatMember[];
  last: ChatMessage | null;
  unread: boolean;
  /** Nombre de messages non lus, quand la messagerie le donne (groupes Gabian). */
  unreadCount?: number;
  updatedAt: string;
}
export type ChatThread = ChatSummary & { messages: ChatMessage[]; canRespond: boolean };

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', laquo: '«', raquo: '»', hellip: '…', euro: '€', deg: '°', ndash: '–', mdash: '—', bull: '•', ldquo: '“', rdquo: '”', middot: '·', rarr: '→',
  agrave: 'à', acirc: 'â', eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', icirc: 'î', iuml: 'ï', ocirc: 'ô', ugrave: 'ù', ucirc: 'û', ccedil: 'ç', oelig: 'œ',
  Agrave: 'À', Eacute: 'É', Egrave: 'È', Ecirc: 'Ê', Ccedil: 'Ç',
};

/** Texte d'un message ou d'une description VPDive : <br> et fins de bloc → retour à la ligne, balises retirées, entités décodées. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const isoOf = (timestamp: unknown, fallback: unknown): string => {
  const t = typeof timestamp === 'number' ? timestamp : Number(timestamp);
  if (Number.isFinite(t) && t > 0) return new Date(t * 1000).toISOString();
  const d = Date.parse(str(fallback));
  return Number.isNaN(d) ? '' : new Date(d).toISOString();
};

const dataOf = (body: unknown): Json => obj(obj(body)?.data) ?? {};
const listOf = (v: unknown): Json[] => (Array.isArray(v) ? v : []).map(obj).filter((x): x is Json => x !== null);

/** Liste des conversations à deux, la plus récente d'abord. */
export function parseConversations(body: unknown, me: ChatMember, pictureUrl: (path: string) => string): ChatSummary[] {
  const byToken = new Map<string, ChatSummary>();
  for (const it of listOf(dataOf(body).items)) {
    const id = str(it.token);
    const socket = str(it.socket);
    if (!id || !socket) continue;
    const other: ChatMember = { uct: socket, name: str(it.name).trim(), picture: pictureUrl(str(it.avatar)) };
    const at = isoOf(it.timestamp, it.date);
    const summary: ChatSummary = {
      id,
      kind: 'direct',
      title: other.name,
      members: [other, me],
      last: { id, from: it.from_me === true ? me.uct : other.uct, text: htmlToText(str(it.preview)), at },
      unread: it.read === false,
      updatedAt: at,
    };
    const prev = byToken.get(id);
    if (!prev || prev.updatedAt < summary.updatedAt) byToken.set(id, summary);
  }
  return [...byToken.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Fil d'une conversation, du plus ancien au plus récent (messages supprimés retirés). */
export function parseThread(body: unknown, me: ChatMember, pictureUrl: (path: string) => string, summary?: ChatSummary | null): ChatThread {
  const o = dataOf(body);
  const known = summary?.members.find((m) => m.uct !== me.uct);
  const other: ChatMember = {
    uct: str(o.socket) || known?.uct || '',
    name: str(o.title).trim() || known?.name || '',
    picture: str(o.avatar) ? pictureUrl(str(o.avatar)) : (known?.picture ?? ''),
  };
  const messages = listOf(o.items)
    .filter((m) => (m.kind === undefined || m.kind === 'message') && m.deleted !== true)
    .map((m): ChatMessage & { ts: number } => {
      const files = Array.isArray(m.files) ? m.files.length : 0;
      const text = htmlToText(str(m.text)) || (files ? `📎 ${files > 1 ? `${files} pièces jointes` : 'pièce jointe'}` : '');
      const at = isoOf(m.timestamp, m.date);
      return { id: str(m.token) || at, from: m.own === true ? me.uct : other.uct, text, at, ts: Number(m.timestamp) || 0 };
    })
    .sort((a, b) => a.ts - b.ts)
    .map(({ ts: _ts, ...m }) => m);
  const last = messages[messages.length - 1] ?? summary?.last ?? null;
  return {
    id: str(o.token) || summary?.id || '',
    kind: 'direct',
    title: other.name || summary?.title || '',
    members: [other, me],
    last,
    unread: false,
    updatedAt: last?.at ?? summary?.updatedAt ?? '',
    messages,
    canRespond: o.can_respond !== false && o.is_close !== true,
  };
}

/** Préfixe des conversations de groupe (sections VPDive) dans l'appli : « group:<jeton> ». */
export const GROUP_PREFIX = 'group:';

/**
 * Fil d'une conversation de groupe (section VPDive) : /messaging/conversation/group/<jeton>,
 * et ses membres (/messaging/groups/<jeton>/members : fullname, socket, avatar).
 * Les membres y sont repérés par leur socket. L'auteur d'un message est lu dans
 * les champs que VPDive est susceptible d'employer (socket, user, author, fullname).
 */
export function parseGroupThread(body: unknown, membersBody: unknown, me: ChatMember, pictureUrl: (path: string) => string): ChatThread {
  const o = dataOf(body);
  const members: ChatMember[] = listOf(dataOf(membersBody).members).map((m) => ({
    uct: m.me === true ? me.uct : str(m.socket) || str(m.fullname),
    name: m.me === true ? me.name : str(m.fullname),
    picture: str(m.avatar) ? pictureUrl(str(m.avatar)) : '',
  }));
  if (!members.some((m) => m.uct === me.uct)) members.push(me);
  const authorOf = (m: Json): string => {
    if (m.own === true) return me.uct;
    const who = obj(m.user) ?? obj(m.author) ?? obj(m.sender) ?? {};
    const socket = str(m.socket) || str(who.socket) || str(who.token);
    const name = str(m.fullname) || str(m.author_name) || str(who.fullname) || str(who.name);
    const known = members.find((x) => (socket && x.uct === socket) || (name && x.name === name));
    if (known) return known.uct;
    const key = socket || name || 'inconnu';
    members.push({ uct: key, name: name || 'Membre', picture: str(m.avatar) ? pictureUrl(str(m.avatar)) : '' });
    return key;
  };
  const messages = listOf(o.items)
    .filter((m) => (m.kind === undefined || m.kind === 'message') && m.deleted !== true)
    .map((m): ChatMessage & { ts: number } => {
      const files = Array.isArray(m.files) ? m.files.length : 0;
      const text = htmlToText(str(m.text)) || (files ? `📎 ${files > 1 ? `${files} pièces jointes` : 'pièce jointe'}` : '');
      const at = isoOf(m.timestamp, m.date);
      return { id: str(m.token) || at, from: authorOf(m), text, at, ts: Number(m.timestamp) || 0 };
    })
    .sort((a, b) => a.ts - b.ts)
    .map(({ ts: _ts, ...m }) => m);
  const last = messages[messages.length - 1] ?? null;
  return {
    id: `${GROUP_PREFIX}${str(o.token) || str(o.group_token)}`,
    kind: 'group',
    title: str(o.title),
    members,
    last,
    unread: false,
    updatedAt: last?.at ?? '',
    messages,
    canRespond: o.can_respond !== false && o.is_close !== true && o.is_member !== false,
  };
}

/**
 * Nombre de conversations non lues : { data: { messages, groups } } de
 * /messaging/counters. Seules les conversations à deux comptent : l'écran
 * Messagerie ne liste pas les groupes, une pastille qui les compterait ne
 * s'effacerait jamais.
 */
export function unreadCount(body: unknown): number {
  const n = Number(dataOf(body).messages);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// ── Pagination de la liste ───────────────────────────────────────

/** Numéro de la page suivante de la liste, null s'il n'y en a pas. */
export function nextPage(body: unknown): number | null {
  const n = dataOf(body).next_page;
  const page = typeof n === 'number' ? n : typeof n === 'string' && /^\d+$/.test(n) ? Number(n) : null;
  return page !== null && page > 0 ? page : null;
}

/** Les conversations plus anciennes ne sont plus montrées : avant le 1er janvier de l'année précédente. */
export function oldestShown(now: Date): string {
  return new Date(now.getFullYear() - 1, 0, 1).toISOString();
}

/** Une page contient-elle une conversation plus ancienne que la limite ? Les suivantes le sont toutes. */
export function reachesCutoff(page: ChatSummary[], cutoff: string): boolean {
  return page.some((c) => !!c.updatedAt && c.updatedAt < cutoff);
}

/**
 * Pages de la liste fusionnées : une conversation une fois (sa version la plus
 * récente), sans les conversations antérieures à la limite, la plus récente
 * d'abord. Une conversation sans date lisible est gardée.
 */
export function mergeConversations(pages: ChatSummary[][], cutoff: string): ChatSummary[] {
  const byId = new Map<string, ChatSummary>();
  for (const c of pages.flat()) {
    const prev = byId.get(c.id);
    if (!prev || prev.updatedAt < c.updatedAt) byId.set(c.id, c);
  }
  return [...byId.values()].filter((c) => !c.updatedAt || c.updatedAt >= cutoff).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
