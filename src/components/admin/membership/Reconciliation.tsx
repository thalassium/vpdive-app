import { useState, type ReactNode } from 'react';
import { useConfirm } from '../../../hooks/useConfirm';
import { acceptanceOf, isElsewhere, type Gap, type GapTab } from '../../../lib/membership';
import { GabianLoader } from '../../Gabian';
import { CheckTable } from './CheckTable';
import { GapLine } from './GapLine';
import { LinkPicker } from './pickers';
import { gapText, jobsFor, type Row } from './shared';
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
 * faire. VPDive se corrige dans le tableau ; relier, régler ailleurs et ignorés
 * sont des listes, sans rien à comparer.
 */
export function Reconciliation({ data, matches, tools }: { data: MembershipData; matches: (r: Row) => boolean; tools: ReactNode }) {
  const { season, checks, rows, loading, haError, loadError, picked, writable, targets, writeJobs, choose } = data;
  const { confirm, confirmDialog } = useConfirm();
  const [chosen, setChosen] = useState<GapTab | null>(null);
  const count = (t: GapTab) => rows.filter((r) => r.tabs.includes(t)).length;
  // Tant que l'admin n'a pas choisi : le premier onglet où il y a à faire.
  const tab = chosen ?? (['link', 'fix', 'elsewhere'] as const).find(count) ?? 'ok';
  const shown = rows.filter((r) => r.tabs.includes(tab) && matches(r));
  const selected = rows.filter((r) => picked.has(r.p.key) && writable(r).length);
  const ignored = (r: Row, g: Gap) => !!acceptanceOf(r.p, g, season, checks).check;

  /** Demande, puis écrit dans VPDive : une personne (ses corrections écrites en toutes lettres) ou les personnes cochées. */
  const write = async (list: { r: Row; gaps: Gap[] }[]) => {
    const fixes = list.flatMap(({ r, gaps }) => gaps.flatMap((g) => (g.fix ? [{ r, f: g.fix }] : [])));
    const one = list.length === 1 ? list[0]! : null;
    const ok = await confirm({
      title: one ? `Mettre à jour la fiche VPDive de ${one.r.match.member!.name} ?` : `Mettre à jour ${list.length} fiches VPDive ?`,
      message: one ? one.gaps.map((g) => gapText(one.r, g)).join('\n') : `${fixes.length} corrections : ${list.map(({ r }) => r.p.name).join(', ')}`,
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
      ) : tab === 'fix' || tab === 'ok' ? (
        <CheckTable rows={shown} data={data} onWrite={(r, gaps) => void write([{ r, gaps }])} />
      ) : (
        <ul className="card divide-y divide-line">
          {shown.map((r) => (
            <li key={r.p.key} className="px-4 py-2 grid gap-x-4 lg:grid-cols-[16rem_minmax(0,1fr)] items-start">
              <p className="py-3 font-semibold text-ink break-words">{r.p.name}</p>
              {tab === 'link' ? (
                <div className="py-1">
                  <LinkPicker row={r} onChoose={(uct, relation) => void choose(r.p, uct, relation)} />
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {tab === 'ignored' && r.match.status === 'missing' && r.match.why && !r.match.parent && (
                    <li className="flex flex-wrap items-center gap-3 py-2 text-sm">
                      <span className="flex-1 min-w-64 text-ink first-letter:uppercase">{r.match.why}</span>
                      <button type="button" onClick={() => void choose(r.p, null)} className="btn btn-quiet sm:h-9 text-sm">
                        Reproposer
                      </button>
                    </li>
                  )}
                  {r.gaps
                    .filter((g) => (tab === 'ignored' ? ignored(r, g) : isElsewhere(g) && !ignored(r, g)))
                    .map((g) => (
                      <GapLine key={g.kind} row={r} gap={g} data={data} />
                    ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      <WriteBar data={data} selected={selected} onWrite={() => void write(selected.map((r) => ({ r, gaps: writable(r) })))} />
      {confirmDialog}
    </div>
  );
}
