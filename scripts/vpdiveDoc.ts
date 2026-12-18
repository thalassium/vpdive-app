/**
 * Veille de la doc OpenAPI de VPDive : comparaison de deux versions de la doc,
 * et repérage des routes que l'appli appelle vraiment.
 * Fonctions pures, utilisées par scripts/vpdive-doc-watch.ts.
 */

export type Json = Record<string, unknown>;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** Copie aux clés triées : deux docs identiques donnent le même texte, quel que soit l'ordre envoyé par VPDive. */
export function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])]));
}

/** « GET /api/x » → description de l'opération (texte stable, pour comparer). */
export function operations(doc: unknown): Map<string, string> {
  const ops = new Map<string, string>();
  const paths = isObj(doc) && isObj(doc.paths) ? doc.paths : {};
  for (const [path, item] of Object.entries(paths)) {
    if (!isObj(item)) continue;
    for (const m of METHODS) if (item[m] !== undefined) ops.set(`${m.toUpperCase()} ${path}`, JSON.stringify(stable(item[m])));
  }
  return ops;
}

export interface DocDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

export function diffDocs(before: unknown, after: unknown): DocDiff {
  const a = operations(before);
  const b = operations(after);
  return {
    added: [...b.keys()].filter((k) => !a.has(k)).sort(),
    removed: [...a.keys()].filter((k) => !b.has(k)).sort(),
    changed: [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k)).sort(),
  };
}

/**
 * Les appels à VPDive passent tous par request / requestList / withToken (src/services/vpdive),
 * vpdiveGet (server/auth.ts) ou call(caller, …) (server/registrations.ts), avec un chemin littéral.
 */
const CALL = /\b(?:request|requestList|withToken|vpdiveGet)\(\s*([`'])(\/[^`']*)\1|\bcall\(\s*caller,\s*([`'])(\/[^`']*)\3/g;

/** Chemins VPDive appelés dans un fichier source, au format de la doc : « /api/calendar/{}/event ». */
export function usedRoutes(source: string): string[] {
  const out = new Set<string>();
  for (const m of source.matchAll(CALL)) {
    const raw = m[2] ?? m[4] ?? '';
    const path = raw.replace(/\$\{[^}]*\}/g, '{}').split('?')[0]!.replace(/\/+$/, '');
    if (path) out.add(`/api${path}`);
  }
  return [...out];
}

/**
 * Un chemin de l'appli (« {} » = valeur variable) correspond-il à un chemin de la doc (« {token} ») ?
 * Deux approximations sont admises, mais pas ensemble dans le même chemin :
 * un mot de l'appli sur un paramètre de la doc (« discussion » pour {view}),
 * une valeur de l'appli sur un mot de la doc (${decision} pour « approve »).
 */
export function matches(used: string, docPath: string): boolean {
  const u = used.split('/');
  const d = docPath.split('/');
  if (u.length !== d.length) return false;
  let wordOnParam = false;
  let valueOnWord = false;
  for (const [i, seg] of u.entries()) {
    const doc = d[i]!;
    if (seg === doc) continue;
    const param = /^\{[^}]+\}$/.test(doc);
    const value = seg.includes('{}');
    if (value && param) continue;
    if (value) valueOnWord = true;
    else if (param) wordOnParam = true;
    else return false;
  }
  return !(wordOnParam && valueOnWord);
}

/**
 * Chemins de la doc qui correspondent le mieux à une route de l'appli : ceux qui ont le plus de
 * segments écrits en toutes lettres en commun. Ainsi « /calendar/unregistered/{} » va à
 * « /calendar/unregistered/{token} » et non à « /calendar/{token}/event ».
 */
export function bestMatches(route: string, paths: Iterable<string>): string[] {
  const u = route.split('/');
  let best = -1;
  let out: string[] = [];
  for (const p of paths) {
    if (!matches(route, p)) continue;
    const score = p.split('/').filter((seg, i) => seg === u[i]).length;
    if (score > best) [best, out] = [score, [p]];
    else if (score === best) out.push(p);
  }
  return out;
}

export interface Impact {
  route: string;
  files: string[];
  /** retirée : la doc ne la connaît plus ; modifiée : une de ses opérations a changé ou disparu. */
  status: 'retirée' | 'modifiée';
  operations: string[];
}

const pathOf = (op: string): string => op.slice(op.indexOf(' ') + 1);

/** Routes utilisées par l'appli que le passage de `before` à `after` touche. */
export function impacts(used: Map<string, string[]>, before: unknown, after: unknown, diff: DocDiff): Impact[] {
  const docPaths = (doc: unknown) => new Set([...operations(doc).keys()].map(pathOf));
  const was = docPaths(before);
  const now = docPaths(after);
  const touched = [...diff.removed, ...diff.changed];
  const out: Impact[] = [];
  for (const [route, files] of [...used].sort(([a], [b]) => a.localeCompare(b))) {
    const targets = bestMatches(route, new Set([...was, ...now]));
    const inNow = targets.some((p) => now.has(p));
    const inBefore = targets.some((p) => was.has(p));
    if (!inNow && inBefore) {
      out.push({ route, files, status: 'retirée', operations: diff.removed.filter((op) => targets.includes(pathOf(op))) });
      continue;
    }
    const ops = touched.filter((op) => targets.includes(pathOf(op)));
    if (ops.length) out.push({ route, files, status: 'modifiée', operations: ops });
  }
  return out;
}

/** Routes utilisées par l'appli que la doc ne décrit pas (déjà le cas avant : simple information). */
export function undocumented(used: Map<string, string[]>, doc: unknown): string[] {
  const paths = [...new Set([...operations(doc).keys()].map(pathOf))];
  return [...used.keys()].filter((r) => !paths.some((p) => matches(r, p))).sort();
}
