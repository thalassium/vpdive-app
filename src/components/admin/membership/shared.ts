import { isElsewhere, type Field, type Fix, type Gap, type ItemView, type Match, type Person, type PersonView, type VpMember, type VpRecord } from '../../../lib/membership';
import type { WriteJob } from '../../../services/memberWriter';

export interface Row {
  p: Person;
  match: Match;
  record: VpRecord | null;
  view: PersonView & { link: ItemView };
  /** Pas de fiche à son nom : les comptes possibles d'un parent. */
  family: VpMember[];
  /** Les écarts, chacun avec son action ; et ceux qu'un admin a ignorés. */
  gaps: Gap[];
  ignored: Gap[];
  /** Les enfants sans fiche rattachés à ce compte. */
  parentOf: string[];
  /** Fiches des candidats pas encore lues : le rapprochement peut encore changer. */
  pending: boolean;
}

export { VPDIVE_MEMBER } from '../../../lib/memberSheet';

export type Base = keyof ItemView;
export const BASES: Base[] = ['vpdive', 'helloasso', 'ffessm'];
export const BASE_LABEL: Record<Base, string> = { vpdive: 'VPDive', helloasso: 'HelloAsso', ffessm: 'FFESSM' };

/** Un groupe de colonnes : une information, les bases qui en parlent, et les écarts de sa fenêtre. */
export interface Group {
  key: Exclude<Field, 'identity'>;
  label: string;
  bases: Base[];
}
// Le compte d'abord : sans compte VPDive, il n'y a rien à comparer dans les autres groupes.
export const GROUPS: Group[] = [
  { key: 'link', label: 'Compte', bases: ['vpdive', 'helloasso', 'ffessm'] },
  { key: 'adhesion', label: 'Adhésion', bases: ['vpdive', 'helloasso'] },
  { key: 'licence', label: 'Licence', bases: ['vpdive', 'helloasso', 'ffessm'] },
  { key: 'insurance', label: 'Assurance', bases: ['vpdive', 'helloasso', 'ffessm'] },
  { key: 'brevets', label: 'Brevets', bases: ['vpdive', 'ffessm'] },
];
/** L'identité (nom, naissance) se regarde avec le compte. */
export const inGroup = (g: Gap, group: Group) => g.field === group.key || (group.key === 'link' && g.field === 'identity');

/** Les écarts à traiter d'un groupe : ni ignorés, ni le compte tant que les fiches se lisent. Son nombre de personnes est le chiffre du titre. */
export const openGaps = (r: Row, group: Group) => r.gaps.filter((g) => inGroup(g, group) && !r.ignored.includes(g) && !(g.field === 'link' && r.pending));

/** « Pas dans VPDive », dit du temps où l'on ne pouvait pas ignorer : rangé avec les ignorés. */
export const setAside = (r: Row) => r.match.status === 'missing' && !!r.match.why && !r.match.parent;

/** Ordre du tableau : à relier ou à rattacher d'abord (cela débloque la ligne), puis les comptes, puis les lignes sans compte. */
export const rank = (r: Row) => (r.match.member ? 1 : openGaps(r, GROUPS[0]!).some((g) => g.kind === 'homonym' || g.kind === 'family') ? 0 : 2);

/**
 * La case se montre-t-elle ? Sans compte VPDive, il n'y a rien à comparer : la
 * ligne est grisée après le compte. Sauf HelloAsso et la FFESSM qui se
 * contredisent (licence payée jamais créée) : cela se règle sur Mon Club, compte ou pas.
 */
export const lit = (r: Row, group: Group, base: Base) => !!r.match.member || group.key === 'link' || (base !== 'vpdive' && r.gaps.some((g) => inGroup(g, group) && isElsewhere(g)));

/** Une correction choisie ; `levels` : les niveaux VPDive retenus pour les brevets. */
export interface Chosen {
  r: Row;
  f: Fix;
  levels?: WriteJob['levels'];
}

/** Une écriture par fiche : toutes les corrections choisies du membre. */
export function jobsFor(selected: Chosen[]): WriteJob[] {
  const jobs: WriteJob[] = [];
  for (const { r, f, levels } of selected) {
    const uct = r.match.member!.id;
    let job = jobs.find((j) => j.uct === uct);
    if (!job) jobs.push((job = { uct, name: r.match.member!.name, fixes: [], levels: [], ...(r.p.ffessm ? { licence: r.p.ffessm.licence } : {}) }));
    job.fixes.push(f);
    if (f.kind === 'insurance' && f.insurance && f.insuranceYear) {
      job.insurance = f.insurance;
      job.insuranceYear = f.insuranceYear;
    }
    if (levels) job.levels.push(...levels);
  }
  return jobs;
}

/** Ce qu'il y a à faire : « Vide → 2026/2027 », ou la phrase du cas. Ce que dit chaque base est dans les colonnes. */
export const todoText = (g: Gap): string => g.case?.text ?? (g.fix ? `${g.fix.before || 'Vide'} → ${g.fix.after}` : 'À vérifier sur la fiche VPDive.');
