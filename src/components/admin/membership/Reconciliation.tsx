import { useState, type ReactNode } from 'react';
import { GabianLoader } from '../../Gabian';
import { CheckTable } from './CheckTable';
import { GroupDialog } from './GroupDialog';
import { GROUPS, openGaps, rank, setAside, type Group, type Row } from './shared';
import type { MembershipData } from './useMembershipData';
import { WriteBar, WriteResults } from './WriteBar';

const FILTERS: { label: string; keep: (r: Row) => boolean }[] = [
  { label: 'À faire', keep: (r) => GROUPS.some((g) => openGaps(r, g).length > 0) },
  { label: 'Tout', keep: () => true },
  { label: 'Ignorés', keep: (r) => r.ignored.length > 0 || setAside(r) },
];

/** Le rapprochement : le tableau montre, la fenêtre de chaque groupe de colonnes corrige. */
export function Reconciliation({ data, matches, tools }: { data: MembershipData; matches: (r: Row) => boolean; tools: ReactNode }) {
  const { rows, loading, haError, loadError, writing } = data;
  const [filter, setFilter] = useState(FILTERS[0]!);
  const [group, setGroup] = useState<Group | null>(null);
  const shown = rows.filter((r) => filter.keep(r) && matches(r)).sort((a, b) => rank(a) - rank(b));

  if (loading) return !haError && !loadError && <GabianLoader label="Lecture de HelloAsso et des membres VPDive…" />;
  return (
    <div className="space-y-4">
      {!group && <WriteResults data={data} />}
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Personnes" className="inline-flex flex-wrap rounded-lg border border-field-border bg-surface p-1">
          {FILTERS.map((f) => (
            <button key={f.label} type="button" role="radio" aria-checked={filter === f} onClick={() => setFilter(f)} className="tab-pill px-3 rounded-md">
              {f.label} <span className="tabular-nums">{rows.filter(f.keep).length}</span>
            </button>
          ))}
        </div>
        {tools}
      </div>
      <CheckTable rows={shown} all={rows} onOpen={setGroup} />
      {shown.length === 0 && <p className="py-10 text-center text-muted">Personne.</p>}
      {writing && !group && <WriteBar data={data} count={0} onWrite={() => undefined} className="sticky bottom-4 z-10 rounded-2xl px-4 bg-bar text-on-bar border border-line shadow-lift" />}
      {group && <GroupDialog group={group} data={data} onClose={() => setGroup(null)} />}
    </div>
  );
}
