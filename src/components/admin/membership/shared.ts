import type { Check, Column, Field, Fix, Gap, GapTab, Match, Person, PersonView, VpMember, VpRecord } from '../../../lib/membership';
import type { WriteJob } from '../../../services/memberWriter';
import type { MembershipData } from './useMembershipData';

export interface Row {
  p: Person;
  match: Match;
  record: VpRecord | null;
  view: PersonView;
  columns: Record<Column, Check>;
  /** Pas de fiche à son nom : les comptes possibles d'un parent. */
  family: VpMember[];
  /** Les écarts, chacun avec son action ; et les onglets qui en découlent. */
  gaps: Gap[];
  tabs: GapTab[];
  /** Fiches des candidats pas encore lues : le rapprochement peut encore changer. */
  pending: boolean;
}

export { VPDIVE_MEMBER } from '../../../lib/memberSheet';

/** Une écriture par fiche : toutes les corrections choisies du membre. */
export function jobsFor(selected: { r: Row; f: Fix }[], targets: MembershipData['targets']): WriteJob[] {
  const jobs: WriteJob[] = [];
  for (const { r, f } of selected) {
    const uct = r.match.member!.id;
    let job = jobs.find((j) => j.uct === uct);
    if (!job) jobs.push((job = { uct, name: r.match.member!.name, fixes: [], levels: [], ...(r.p.ffessm ? { licence: r.p.ffessm.licence } : {}) }));
    job.fixes.push(f);
    if (f.kind === 'insurance' && f.insurance && f.insuranceYear) {
      job.insurance = f.insurance;
      job.insuranceYear = f.insuranceYear;
    }
    if (f.kind === 'brevets') for (const t of targets(f)) if (t.level) job.levels.push({ id: t.level.id, name: t.level.name });
  }
  return jobs;
}

export const FIELD_LABEL: Record<Field, string> = { link: 'Compte', identity: 'Identité', licence: 'Licence', adhesion: 'Adhésion', insurance: 'Assurance', brevets: 'Brevets' };

/** « Licence : jusqu'au 31/12/2026 → jusqu'au 31/12/2027 », ou la phrase du cas. */
export const gapText = (row: Row, g: Gap) =>
  g.case?.text ?? `${FIELD_LABEL[g.field]} : ${g.fix ? `${g.fix.before} → ${g.fix.after}` : `${row.view[g.field as 'insurance'].vpdive.text} → ${row.view[g.field as 'insurance'].ffessm.text}`}`;
