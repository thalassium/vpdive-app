/**
 * Demandes d'inscription au club, par l'API de la page « Profil des membres »
 * de VPDive (sa nouvelle version ; l'ancien écran /f/user/… répond 410 depuis
 * décembre 2026). Appels faits au nom de l'admin qui demande, avec ses en-têtes :
 *   GET  /api/club/users?status=3                 demandes en attente (état club_pending)
 *   POST /api/club/users/{jeton}/accept {member}  accepter : membre (1) ou invité (0 : pas de
 *                                                 messagerie, invisible des autres membres)
 *   POST /api/club/users/{jeton}/refuse           refuser l'accès au site
 * VPDive vérifie lui-même les droits de l'admin.
 */
import { HttpError, VPDIVE_FIREWALL_MESSAGE, isFirewallBlock, vpdiveFetch, type Caller } from './auth.js';

export const API = (process.env.VPDIVE_API_BASE ?? 'https://septentrion-env.vpdive.com/api').replace(/\/$/, '');
export const ORIGIN = API.replace(/\/api$/, '');

export interface RegistrationRequest {
  /** Jeton de la demande (celui des actions accepter / refuser). */
  token: string;
  name: string;
  /** Coordonnées que VPDive montre à l'admin (e-mail masqué, téléphone, ville), en texte. */
  contact: string;
  picture: string;
  /** « En attente de votre réponse »… */
  status: string;
}
export type Decision = 'member' | 'guest' | 'refuse';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const STATES: Record<string, string> = { club_pending: 'En attente de votre réponse' };

/** Un appel à l'API de VPDive au nom de l'admin ; erreurs traduites. */
export async function call(caller: Caller, path: string, body?: Json): Promise<Json> {
  const res = await vpdiveFetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Accept: 'application/json', ...caller.headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (isFirewallBlock(res)) throw new HttpError(429, VPDIVE_FIREWALL_MESSAGE);
  const json = obj(await res.json().catch(() => null));
  const message = str(json?.message);
  if (res.status === 401) throw new HttpError(401, 'Session VPDive expirée.');
  if (res.status === 403) throw new HttpError(403, message || 'VPDive refuse l’accès aux demandes d’inscription (droits de gestion des membres requis).');
  if (!res.ok || !json || json.success === false) throw new HttpError(502, message || `VPDive a refusé l’opération (HTTP ${res.status}).`);
  return json;
}

function toRequest(row: Json): RegistrationRequest {
  const picture = str(row.profile_picture);
  const name = str(row.fullname) || `${str(row.last_name)} ${str(row.first_name)}`.trim();
  const address = obj(row.address);
  const state = str(row.state);
  return {
    token: str(row.token),
    name: name || 'Sans nom',
    contact: [str(row.email_masked), str(row.cellphone), str(row.phone), str(address?.city)].filter(Boolean).join(' · '),
    picture: !picture || picture.includes('/files/images/') ? '' : picture.startsWith('http') ? picture : `${ORIGIN}${picture}`,
    status: STATES[state] ?? state,
  };
}

/** Les demandes en attente (statut 3 de la liste des membres). */
export async function registrationRequests(caller: Caller): Promise<RegistrationRequest[]> {
  const q = new URLSearchParams({ status: '3', per_page: '200', page: '1', search: '', sort: 'name', dir: 'asc' });
  const res = await call(caller, `/club/users?${q}`);
  const rows = obj(res.data)?.rows;
  if (!Array.isArray(rows)) throw new HttpError(502, 'Liste des demandes d’inscription illisible.');
  return rows
    .map(obj)
    .filter((r): r is Json => r !== null)
    .map(toRequest)
    .filter((x) => x.token);
}

/** Accepte (membre ou invité) ou refuse une demande, puis relit la liste pour s'en assurer. */
export async function decideRegistration(caller: Caller, token: string, decision: Decision): Promise<RegistrationRequest[]> {
  if (!/^[\w-]{20,80}$/.test(token)) throw new HttpError(400, 'Demande inconnue.');
  const before = await registrationRequests(caller);
  if (!before.some((x) => x.token === token)) throw new HttpError(409, 'Cette demande n’est plus en attente : rechargez la liste.');
  if (decision === 'refuse') await call(caller, `/club/users/${token}/refuse`, {});
  else await call(caller, `/club/users/${token}/accept`, { member: decision === 'member' ? 1 : 0 });
  const after = await registrationRequests(caller);
  if (after.some((x) => x.token === token)) throw new HttpError(502, 'VPDive n’a pas pris en compte la décision : la demande est toujours en attente.');
  return after;
}
