import { Check, EqualNot, X } from 'lucide-react';
import type { Cell } from '../../../lib/membership';
import { PersonName } from './GapLine';
import { BASE_LABEL, GROUPS, openGaps, type Group, type Row } from './shared';

/** Premier filet de chaque groupe. */
const EDGE = 'border-l border-line';

/**
 * Le tableau de contrôle : une ligne par personne, un groupe de colonnes par
 * information, un signe par base. Il ne fait que montrer : le titre d'un groupe
 * ouvre la fenêtre où l'on corrige (GroupDialog).
 */
export function CheckTable({ rows, all, onOpen }: { rows: Row[]; /** Toutes les personnes : le compte de chaque titre ne suit pas le filtre. */ all: Row[]; onOpen: (group: Group) => void }) {
  return (
    // Sous 1280 px, le tableau défile de côté ; au-delà, pas de défilement ici, pour que ses titres restent collés en haut de la page.
    <div className="card max-xl:overflow-x-auto">
      <table className="w-full min-w-[68rem] table-fixed text-sm text-left">
        <colgroup>
          <col className="w-[22%]" />
          {GROUPS.flatMap((g) => g.bases.map((b) => <col key={g.key + b} />))}
        </colgroup>
        <thead className="xl:sticky xl:top-16 z-10 bg-bar text-on-bar">
          <tr>
            <th rowSpan={2} scope="col" className="px-4 pb-2.5 align-bottom xl:rounded-tl-2xl">
              Personne
            </th>
            {GROUPS.map((g) => {
              const n = all.filter((r) => openGaps(r, g).length).length;
              return (
                <th key={g.key} colSpan={g.bases.length} scope="colgroup" className={`px-2 pt-2.5 pb-1 text-center ${EDGE}`}>
                  <button type="button" aria-haspopup="dialog" onClick={() => onOpen(g)} className={`btn ${n ? 'btn-primary' : 'btn-quiet'} sm:h-9 px-3 text-sm`}>
                    {g.label} {n > 0 && <span className="tabular-nums">· {n}</span>}
                  </button>
                </th>
              );
            })}
          </tr>
          <tr>
            {GROUPS.flatMap((g) =>
              g.bases.map((b, i) => (
                <th key={g.key + b} scope="col" className={`px-1 pb-2.5 text-center text-xs font-normal ${i ? '' : EDGE}`}>
                  {BASE_LABEL[b]}
                </th>
              )),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.p.key} className="border-t border-line hover:bg-raised">
              <th scope="row" className="px-4 py-2 font-normal">
                <PersonName row={r} />
              </th>
              {GROUPS.flatMap((g) =>
                g.bases.map((b, i) => (
                  <td key={g.key + b} className={`px-1 py-2 ${i ? '' : EDGE}`}>
                    <Sign cell={r.view[g.key][b]} pending={r.pending && b === 'vpdive'} />
                  </td>
                )),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SIGNS = { ok: [Check, 'text-ok'], missing: [X, 'text-danger'], diff: [EqualNot, 'text-warn'] } as const;

function Sign({ cell, pending }: { cell: Cell; pending: boolean }) {
  if (pending || cell.mark === 'na') {
    return (
      <span title={pending ? 'lecture de la fiche' : cell.text} className="block text-center text-muted">
        {pending ? '…' : '–'}
      </span>
    );
  }
  const [Icon, tone] = SIGNS[cell.mark];
  return (
    <span title={cell.text} className="flex justify-center">
      <Icon role="img" aria-label={cell.text} className={`w-5 h-5 ${tone}`} />
    </span>
  );
}
