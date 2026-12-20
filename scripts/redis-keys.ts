/**
 * Liste les clés de la base Upstash de production qui correspondent à un motif,
 * avec le jeton en lecture seule d'Upstash : ce script ne peut rien écrire.
 *
 * Usage : npx tsx scripts/redis-keys.ts 'club:*:member-writes'
 *
 * Demande REDIS_READONLY_URL et REDIS_READONLY_TOKEN (environnement ou .env.local).
 * Ces noms ne sont volontairement pas ceux que lit server/store.ts : un script
 * d'écriture (restore --apply) ne peut pas viser la production avec ce jeton.
 * N'affiche que des noms de clés, jamais leur contenu.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const envFile = join(import.meta.dirname, '..', '.env.local');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const url = process.env.REDIS_READONLY_URL;
const token = process.env.REDIS_READONLY_TOKEN;
const pattern = process.argv[2];
if (!url || !token || !pattern) {
  console.error("Usage : npx tsx scripts/redis-keys.ts '<motif>'  (REDIS_READONLY_URL et REDIS_READONLY_TOKEN requis)");
  process.exit(1);
}

const keys: string[] = [];
let cursor = '0';
do {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(['SCAN', cursor, 'MATCH', pattern, 'COUNT', '1000']),
  });
  const body = (await res.json()) as { result?: [string, string[]]; error?: string };
  if (!res.ok || !body.result) throw new Error(`Upstash : ${body.error ?? res.status}`);
  cursor = body.result[0];
  keys.push(...body.result[1]);
} while (cursor !== '0');

for (const k of keys.sort()) console.log(k);
console.error(`${keys.length} clé(s)`);
