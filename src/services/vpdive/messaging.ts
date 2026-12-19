/**
 * Messagerie VPDive (/messaging) : conversations, fils, non-lus, envoi. Les
 * formes des réponses sont lues dans lib/vpdiveChat.ts.
 *
 * VPDive a retiré son ancienne messagerie (/messages_/…, 404 depuis décembre 2026) ;
 * celle-ci est la route de sa nouvelle version (même source que son site). Les
 * personnes y sont repérées par leur `socket` utilisateur.
 */
import { VpDiveError, type CallPace } from './transport';
import { obj, str, type Json } from './parse';
import { request } from './auth';
import { MEMBER_TTL } from './members';
import { normalizeName } from '../../lib/fuzzy';

/** Conversations à deux, une page (0 : la plus récente) : { data: { items, next_page } }. */
export function messageList(page = 0): Promise<Json> {
  return request(`/messaging/discussions?page=${page}`);
}

/** Fil d'une conversation, par son jeton : les derniers messages (page 0). Groupe : view 'group'. */
export function messageThread(conversation: string, view: 'discussion' | 'group' = 'discussion'): Promise<Json> {
  return request(`/messaging/conversation/${view}/${encodeURIComponent(conversation)}`);
}

/** Conversations de groupe (sections VPDive) dont la personne connectée fait partie. */
export function messageGroups(): Promise<Json> {
  return request('/messaging/groups');
}

/** Membres d'une conversation de groupe : fullname, socket, avatar. */
export function messageGroupMembers(group: string): Promise<Json> {
  return request(`/messaging/groups/${encodeURIComponent(group)}/members`);
}

/** Compteurs de non-lus : { data: { messages, groups } }. */
export function messageNotifications(): Promise<Json> {
  return request('/messaging/counters');
}

function refused(res: Json): boolean {
  return res.success === false || !!res.error;
}

/** Répond dans une conversation existante. */
export async function messageReply(conversation: string, text: string, view: 'discussion' | 'group' = 'discussion'): Promise<void> {
  const form = new FormData();
  form.append('token', conversation);
  form.append('view', view);
  form.append('message', text);
  const res = await request('/messaging/send', { method: 'POST', body: form });
  if (refused(res)) throw new VpDiveError(str(res.message) || 'Le message n’a pas été envoyé.', 0);
}

/**
 * Écrit à une ou plusieurs personnes (sockets utilisateur VPDive) : VPDive ouvre
 * la conversation au premier message.
 */
export async function messageStart(sockets: string[], text: string): Promise<void> {
  const form = new FormData();
  form.append('recipients', JSON.stringify(sockets.map((token) => ({ type: 'contacts', token }))));
  form.append('message', text);
  const res = await request('/messaging/send-members', { method: 'POST', body: form });
  const rejected = obj(res.data)?.rejected;
  if (refused(res) || (Array.isArray(rejected) && rejected.length > 0)) {
    throw new VpDiveError(str(res.message) || 'VPDive a refusé le message pour ce destinataire.', 0);
  }
}

/** Socket utilisateur VPDive d'un membre (celui de la messagerie), à partir de son jeton d'adhésion. */
export async function socketOf(uct: string, opts: CallPace = {}): Promise<string> {
  const res = await request(`/user?uct_token=${encodeURIComponent(uct)}`, { ...opts, ttl: MEMBER_TTL });
  const socket = str((obj(res.data) ?? res).socket);
  if (!socket) throw new VpDiveError('Membre introuvable dans la messagerie VPDive.', 0);
  return socket;
}

/**
 * Socket d'une personne, par son nom, dans les destinataires de la messagerie
 * (recherche VPDive : 2 caractères au moins, sous-chaîne). Le nom complet
 * d'abord, puis chaque mot du nom, du plus long au plus court.
 */
export async function recipientSocket(name: string): Promise<string> {
  const wanted = normalizeName(name);
  const words = name.split(/\s+/).filter((w) => w.length >= 2).sort((a, b) => b.length - a.length);
  for (const q of [name.trim(), ...words]) {
    const res = await request(`/messaging/recipients?q=${encodeURIComponent(q)}`);
    const contacts = obj(res.data)?.contacts;
    const found = (Array.isArray(contacts) ? contacts : []).map(obj).find((c) => c && normalizeName(str(c.name)) === wanted);
    const token = str(found?.token);
    if (token) return token;
  }
  throw new VpDiveError('Cette personne n’est pas joignable par la messagerie VPDive.', 0);
}
