/**
 * Veille de la doc de l'API VPDive (lancée chaque nuit par .github/workflows/vpdive-doc-watch.yml).
 *
 * 1. télécharge la doc publique (aucun identifiant : /api/doc.json est ouvert) ;
 * 2. la compare à la copie du dépôt, docs/vpdive-api.json ;
 * 3. croise les différences avec les routes que l'appli appelle (src/, server/) ;
 * 4. écrit un rapport Markdown et met la copie à jour.
 *
 * Sorties GitHub (GITHUB_OUTPUT) : changed=true|false (la doc a bougé),
 * impacted=true|false (une route utilisée par l'appli est retirée ou modifiée).
 *
 * Usage local : npm run doc:watch [-- --report rapport.md]
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { diffDocs, impacts, stable, undocumented, usedRoutes, type DocDiff, type Impact } from './vpdiveDoc.js';

const ROOT = join(import.meta.dirname, '..');
const SNAPSHOT = join(ROOT, 'docs', 'vpdive-api.json');
const URL = process.env.VPDIVE_DOC_URL ?? 'https://septentrion-env.vpdive.com/api/doc.json';
const reportArg = process.argv.indexOf('--report');
const REPORT = reportArg > 0 ? process.argv[reportArg + 1] : undefined;
const MAX_LIST = 60;

async function download(): Promise<unknown> {
  let last: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const doc = (await res.json()) as { paths?: Record<string, unknown> };
      const count = Object.keys(doc?.paths ?? {}).length;
      // Garde-fou : une page d'erreur ou une doc tronquée ne doit pas écraser la copie.
      if (count < 100) throw new Error(`doc suspecte : ${count} routes seulement`);
      return doc;
    } catch (e) {
      last = e;
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 10_000));
    }
  }
  throw new Error(`Doc VPDive illisible (${URL}) : ${last instanceof Error ? last.message : String(last)}`);
}

/** Route utilisée → fichiers qui l'appellent. */
function scanCode(): Map<string, string[]> {
  const used = new Map<string, string[]>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
        for (const r of usedRoutes(readFileSync(p, 'utf8'))) {
          const file = relative(ROOT, p).replaceAll('\\', '/');
          used.set(r, [...(used.get(r) ?? []), file]);
        }
      }
    }
  };
  walk(join(ROOT, 'src'));
  walk(join(ROOT, 'server'));
  return used;
}

const list = (items: string[]) =>
  items.length ? items.slice(0, MAX_LIST).map((i) => `- \`${i}\``).join('\n') + (items.length > MAX_LIST ? `\n- … et ${items.length - MAX_LIST} autres` : '') : '_aucune_';

function report(diff: DocDiff, hit: Impact[], missing: string[], used: number): string {
  const lines = [`Doc comparée : ${URL}`, `Routes appelées par l'appli : ${used}`, ''];
  if (hit.length) {
    lines.push('## Routes utilisées par l\'appli touchées', '', '| Route | État | Opérations | Fichiers |', '|---|---|---|---|');
    for (const i of hit) lines.push(`| \`${i.route}\` | ${i.status} | ${i.operations.map((o) => `\`${o}\``).join('<br>') || '—'} | ${i.files.join('<br>')} |`);
    lines.push('');
  } else lines.push('Aucune route utilisée par l\'appli n\'est touchée.', '');
  lines.push(`## Changements de la doc`, '', `### Ajoutées (${diff.added.length})`, list(diff.added), '', `### Retirées (${diff.removed.length})`, list(diff.removed), '', `### Modifiées (${diff.changed.length})`, list(diff.changed), '');
  if (missing.length) lines.push(`## Routes appelées par l'appli absentes de la doc (${missing.length})`, '', 'À vérifier à la main : elles ont pu disparaître sans que la doc les ait jamais décrites.', '', list(missing), '');
  return lines.join('\n');
}

function output(key: string, value: string) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

const after = await download();
const used = scanCode();
const before: unknown = existsSync(SNAPSHOT) ? JSON.parse(readFileSync(SNAPSHOT, 'utf8')) : null;
const text = JSON.stringify(stable(after), null, 1) + '\n';
const changed = !before || JSON.stringify(stable(before), null, 1) + '\n' !== text;

const diff = before ? diffDocs(before, after) : { added: [], removed: [], changed: [] };
const hit = before ? impacts(used, before, after, diff) : [];
const md = before ? report(diff, hit, undocumented(used, after), used.size) : 'Première copie de la doc enregistrée : rien à comparer.';

if (changed) writeFileSync(SNAPSHOT, text);
if (REPORT) writeFileSync(REPORT, md);
output('changed', String(changed));
output('impacted', String(hit.length > 0));
output('summary', `+${diff.added.length} -${diff.removed.length} ~${diff.changed.length}, ${hit.length} route(s) de l'appli touchée(s)`);
console.log(md);
