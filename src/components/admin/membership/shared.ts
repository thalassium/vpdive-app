import type { Case, Fix, Gap, GapStatus, Match, Person, PersonView, VpMember, VpRecord } from '../../../lib/membership';
import type { WriteJob } from '../../../services/memberWriter';
import type { MembershipData } from './useMembershipData';

export interface Row {
  p: Person;
  match: Match;
  record: VpRecord | null;
  view: PersonView;
  fixes: Fix[];
  /** Pas de fiche à son nom : les comptes possibles d'un parent. */
  family: VpMember[];
  cases: Case[];
  /** Les écarts, chacun avec son action, dans l'ordre des colonnes ; et l'onglet qui en découle. */
  gaps: Gap[];
  status: GapStatus;
  /** Fiches des candidats pas encore lues : le rapprochement peut encore changer. */
  pending: boolean;
}

export { VPDIVE_MEMBER } from '../../../lib/memberSheet';

/** Clé d'une correction cochée : la personne et le type. */
export const fixKey = (r: Row, f: Fix) => `${r.p.key}|${f.kind}`;

/** Une écriture par fiche : toutes les corrections cochées du membre. */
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

