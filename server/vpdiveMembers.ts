/**
 * L'index des membres VPDive pour le rapprochement des adhésions : licence,
 * e-mail et naissance de chaque compte, en deux lectures au nom de l'admin
 * (au lieu d'une fiche par membre) :
 *   GET /api/club/users/download       classeur Excel de tous les comptes (UserExport), saisons comprises
 *   GET /api/club/users?status=0,1     la liste (membres et invités), 100 par page : le jeton
 * Le classeur n'a pas le jeton du compte : il est retrouvé par le nom (mêmes
 * mots, ordre et accents mis à part), ou par l'e-mail quand VPDive affiche
 * l'e-mail à la place du nom. Un nom porté par deux comptes reste sans jeton.
 * Rien n'est gardé côté serveur.
 */
import { inflateRawSync } from 'node:zlib';
import { HttpError, VPDIVE_FIREWALL_MESSAGE, isFirewallBlock, vpdiveFetch, type Caller } from './auth.js';
import { API, ORIGIN, call } from './registrations.js';

export interface VpIndexEntry {
  uct: string;
  name: string;
  /** Colonne « Nom » du classeur : le nom de famille seul. */
  lastName: string;
  picture: string;
  licence: string;
  email: string;
  /** AAAA-MM-JJ, ou vide. */
  birthday: string;
  /** Saisons d'adhésion, par leur année de fin (« 2026/2027 » → « 2027 »). */
  seasons: string[];
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s: string) => s.replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (XML_ENTITIES[e] ?? m)));
const texts = (xml: string) => unxml([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
const colIndex = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Les fichiers d'une archive zip (répertoire central : les tailles y sont toujours justes). */
function unzip(buf: Buffer): Map<string, Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new HttpError(502, 'Export des membres VPDive illisible (pas un classeur Excel).');
  const files = new Map<string, Buffer>();
  let p = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    files.set(name, method === 8 ? inflateRawSync(data) : data);
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}

/** La première feuille d'un classeur Excel, en lignes de textes (cellules vides : ''). */
export function readXlsx(buf: Buffer): string[][] {
  const files = unzip(buf);
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]!));
  const sheet = files.get('xl/worksheets/sheet1.xml')?.toString('utf8');
  if (!sheet) throw new HttpError(502, 'Export des membres VPDive illisible (feuille absente).');
  return [...sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
    const cells: string[] = [];
    for (const c of row[1]!.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const body = c[3] ?? '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '';
      const type = /t="(\w+)"/.exec(c[2]!)?.[1];
      cells[colIndex(c[1]!)] = type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? texts(body) : unxml(v);
    }
    return Array.from(cells, (x) => x ?? '');
  });
}

/** Date Excel (jours depuis le 30/12/1899) ou JJ/MM/AAAA, en AAAA-MM-JJ. */
export function excelDay(v: string): string {
  const fr = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v.trim());
  if (fr) return `${fr[3]}-${fr[2]}-${fr[1]}`;
  const n = Number(v);
  if (!v.trim() || !Number.isFinite(n) || n < 1) return '';
  return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000).toISOString().slice(0, 10);
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Mêmes mots, accents, casse et ordre mis à part (comme lib/membership sameName). */
const nameKey = (s: string) => plain(s).split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');

/** Les lignes du classeur (en-têtes : la ligne qui a « Licence », « Email » et « Date de naissance »). */
export function exportRows(rows: string[][]): Omit<VpIndexEntry, 'uct' | 'picture'>[] {
  const h = rows.findIndex((r) => r.includes('Licence') && r.includes('Email') && r.includes('Date de naissance'));
  if (h < 0) throw new HttpError(502, 'Export des membres VPDive : colonnes Licence, Email ou Date de naissance introuvables.');
  const col = (label: string) => rows[h]!.indexOf(label);
  const [lic, last, first, birth, email] = ['Licence', 'Nom', 'Prénom', 'Date de naissance', 'Email'].map(col) as [number, number, number, number, number];
  const years = col('Année(s)');
  return rows.slice(h + 1).map((r) => ({
    name: `${r[first] ?? ''} ${r[last] ?? ''}`.trim(),
    lastName: (r[last] ?? '').trim(),
    licence: (r[lic] ?? '').trim(),
    email: (r[email] ?? '').trim().toLowerCase(),
    birthday: excelDay(r[birth] ?? ''),
    seasons: [...(r[years] ?? '').matchAll(/\d{4}\/(\d{4})/g)].map((m) => m[1]!),
  })).filter((x) => x.name || x.email);
}

/** Le jeton de chaque ligne du classeur, d'après la liste : par le nom s'il est unique des deux côtés, sinon par l'e-mail affiché en guise de nom. */
export function joinTokens(rows: ReturnType<typeof exportRows>, list: { uct: string; name: string; picture: string }[]): VpIndexEntry[] {
  const count = (keys: string[]) => keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>());
  const rowNames = count(rows.map((r) => nameKey(r.name)));
  const listNames = count(list.map((m) => nameKey(m.name)));
  const byName = new Map(list.map((m) => [nameKey(m.name), m]));
  const byEmail = new Map(list.filter((m) => m.name.includes('@')).map((m) => [m.name.toLowerCase(), m]));
  const out: VpIndexEntry[] = [];
  for (const r of rows) {
    const k = nameKey(r.name);
    const m = (k && rowNames.get(k) === 1 && listNames.get(k) === 1 ? byName.get(k) : undefined) ?? byEmail.get(r.email);
    if (m) out.push({ ...r, uct: m.uct, name: m.name.includes('@') ? r.name : m.name, picture: m.picture });
  }
  return out;
}

/** Le classeur de tous les comptes, au nom de l'admin. */
async function download(caller: Caller): Promise<Buffer> {
  const res = await vpdiveFetch(`${API}/club/users/download`, { headers: { ...caller.headers } });
  if (isFirewallBlock(res)) throw new HttpError(429, VPDIVE_FIREWALL_MESSAGE);
  if (res.status === 401) throw new HttpError(401, 'Session VPDive expirée.');
  if (!res.ok) throw new HttpError(502, `VPDive refuse l’export des membres (HTTP ${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

/** Membres et invités, page après page (VPDive en donne 100 au plus). */
async function accounts(caller: Caller): Promise<{ uct: string; name: string; picture: string }[]> {
  const out: { uct: string; name: string; picture: string }[] = [];
  for (let page = 1; page <= 20; page++) {
    const q = new URLSearchParams({ status: '0,1', per_page: '100', page: String(page), search: '', sort: 'name', dir: 'asc' });
    const data = obj((await call(caller, `/club/users?${q}`)).data);
    const rows = Array.isArray(data?.rows) ? data.rows.map(obj).filter((r): r is Json => r !== null) : [];
    for (const r of rows) {
      const picture = str(r.profile_picture);
      if (str(r.token)) out.push({ uct: str(r.token), name: str(r.fullname), picture: !picture || picture.includes('/files/images/') ? '' : picture.startsWith('http') ? picture : `${ORIGIN}${picture}` });
    }
    if (rows.length < 100 || page >= Number(data?.pages ?? 0)) break;
  }
  return out;
}

export async function vpdiveIndex(caller: Caller): Promise<VpIndexEntry[]> {
  const [buf, list] = [await download(caller), await accounts(caller)];
  return joinTokens(exportRows(readXlsx(buf)), list);
}
