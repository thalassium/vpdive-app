import { useState, type ReactNode } from 'react';
import { useConfirm } from '../../../hooks/useConfirm';
import { sameName, type Gap, type GapTab } from '../../../lib/membership';
import { GabianLoader } from '../../Gabian';
import { CheckTable } from './CheckTable';
import { FIELD_LABEL, gapText, jobsFor, type Row } from './shared';
import type { MembershipData } from './useMembershipData';
import { WriteBar, WriteResults } from './WriteBar';

const TABS: { key: GapTab; label: string }[] = [
  { key: 'link', label: 'À relier' },
  { key: 'fix', label: 'À corriger' },
  { key: 'elsewhere', label: 'À régler ailleurs' },
  { key: 'ignored', label: 'Ignorés' },
  { key: 'ok', label: 'À jour' },
];

/**
 * Le rapprochement : les personnes de la saison, rangées par ce qu'il y a à
 * faire ; le même tableau partout, avec l'action de l'onglet.
 */
export function Reconciliation({ data, matches, tools }: { data: MembershipData; matches: (r: Row) => boolean; tools: ReactNode }) {
  const { rows, loading, haError, loadError, writable, writing, targets, writeJobs } = data;
  const { confirm, confirmDialog } = useConfirm();
  const [chosen, setChosen] = useState<GapTab | null>(null);
  const count = (t: GapTab) => rows.filter((r) => r.tabs.includes(t)).length;
  // Tant que l'admin n'a pas choisi : le premier onglet où il y a à faire.
  const tab = chosen ?? (['link', 'fix', 'elsewhere'] as const).find(count) ?? 'ok';
  const shown = rows.filter((r) => r.tabs.includes(tab) && matches(r));

  /** Demande, puis écrit dans VPDive : une personne (ses corrections écrites en toutes lettres) ou les personnes cochées. */
  const write = async (list: { r: Row; gaps: Gap[] }[]) => {
    const fixes = list.flatMap(({ r, gaps }) => gaps.flatMap((g) => (g.fix ? [{ r, f: g.fix }] : [])));
    const one = list.length === 1 ? list[0]! : null;
    // La fiche visée est nommée quand elle porte un autre nom : un lien choisi par erreur se voit avant d'écrire.
    const who = (r: Row) => (sameName(r.p.name, r.match.member!.name) ? r.p.name : `${r.p.name} (fiche « ${r.match.member!.name} »)`);
    const ok = await confirm({
      title: one ? `Mettre à jour la fiche VPDive de ${who(one.r)} ?` : `Mettre à jour ${list.length} fiches VPDive ?`,
      message: one ? one.gaps.map((g) => gapText(one.r, g)).join('\n') : list.map(({ r, gaps }) => `${who(r)} : ${gaps.map((g) => FIELD_LABEL[g.field]).join(', ')}`).join('\n'),
      confirmLabel: 'Mettre à jour VPDive',
    });
    if (ok) await writeJobs(jobsFor(fixes, targets));
  };

  if (loading) return !haError && !loadError && <GabianLoader label="Lecture de HelloAsso et des membres VPDive…" />;
  return (
    <div className="space-y-4">
      <WriteResults data={data} />
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Personnes" className="inline-flex flex-wrap rounded-lg border border-field-border bg-surface p-1">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="radio" aria-checked={tab === t.key} onClick={() => setChosen(t.key)} className="tab-pill px-3 rounded-md">
              {t.label} <span className="tabular-nums">{count(t.key)}</span>
            </button>
          ))}
        </div>
        {tools}
      </div>
      {shown.length === 0 ? (
        <p className="py-10 text-center text-muted">{rows.length ? 'Personne dans cet onglet.' : 'Aucune adhésion ni licence pour cette saison.'}</p>
      ) : (
        <CheckTable tab={tab} rows={shown} data={data} onWrite={(r, gaps) => void write([{ r, gaps }])} />
      )}
      {(tab === 'fix' || writing) && <WriteBar data={data} rows={rows.filter((r) => writable(r).length)} onWrite={(list) => void write(list.map((r) => ({ r, gaps: writable(r) })))} />}
      {confirmDialog}
    </div>
  );
}
