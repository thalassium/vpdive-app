import type { Field, Fix, Gap, ItemView, Match, Person, PersonView, VpMember, VpRecord } from '../../../lib/membership';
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

type Base = keyof ItemView;
export const BASE_LABEL: Record<Base, string> = { vpdive: 'VPDive', helloasso: 'HelloAsso', ffessm: 'FFESSM' };

/** Un groupe de colonnes : une information, les bases qui en parlent, et les écarts de sa fenêtre. */
export interface Group {
  key: Exclude<Field, 'identity'>;
  label: string;
  bases: Base[];
}
export const GROUPS: Group[] = [
  { key: 'adhesion', label: 'Adhésion', bases: ['vpdive', 'helloasso'] },
  { key: 'link', label: 'Compte', bases: ['vpdive', 'helloasso', 'ffessm'] },
  { key: 'licence', label: 'Licence', bases: ['vpdive', 'helloasso', 'ffessm'] },
  { key: 'insurance', label: 'Assurance', bases: ['vpdive', 'helloasso', 'ffessm'] },
  { key: 'brevets', label: 'Brevets', bases: ['vpdive', 'ffessm'] },
];
/** L'identité (nom, naissance) se regarde avec le compte. */
export const inGroup = (g: Gap, group: Group) => g.field === group.key || (group.key === 'link' && g.field === 'identity');

/** Sans compte, et aucun ne lui ressemble : rien à faire tant que la personne ne s'est pas inscrite. */
export const isWaiting = (r: Row) => !r.pending && !r.match.member && !r.match.parent && !r.match.candidates.length && !r.family.length;

/** Les écarts à traiter d'un groupe : ni ignorés, ni en attente d'inscription, ni encore en lecture. */
export const openGaps = (r: Row, group: Group) => r.gaps.filter((g) => inGroup(g, group) && !r.ignored.includes(g) && !(g.field === 'link' && (r.pending || isWaiting(r))));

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

/** « Vide → 2026/2027 », la phrase du cas, ou ce que dit chaque base. */
export function gapText(row: Row, g: Gap): string {
  if (g.case) return g.case.text;
  if (g.fix) return `${g.fix.before || 'Vide'} → ${g.fix.after}`;
  const v = row.view[g.field as Group['key']];
  return (['vpdive', 'helloasso', 'ffessm'] as const).filter((b) => v[b].mark !== 'na').map((b) => `${BASE_LABEL[b]} : ${v[b].text}`).join(' · ');
}
