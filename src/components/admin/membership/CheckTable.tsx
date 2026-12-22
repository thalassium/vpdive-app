import { Check, EqualNot, X } from 'lucide-react';
import type { Cell, Mark } from '../../../lib/membership';
import { PersonName } from './GapLine';
import { BASE_LABEL, GROUPS, lit, openGaps, type Group, type Row } from './shared';

/** Premier filet de chaque groupe. */
const EDGE = 'border-l border-line';
/** Les colonnes en toutes lettres sont plus larges que celles d'un signe. */
const WIDE: Record<string, string> = { linkvpdive: 'w-[9.5rem]', brevetsvpdive: 'w-[7rem]', brevetsffessm: 'w-[6rem]' };

/**
 * Le tableau de contrôle : une ligne par personne, un groupe de colonnes par
 * information, un signe par base. Le compte VPDive vient d'abord, en toutes
 * lettres : sans lui, le reste de la ligne est grisé. Le tableau ne fait que
 * montrer : le titre d'un groupe ouvre la fenêtre où l'on corrige (GroupDialog).
 */
export function CheckTable({ rows, all, onOpen }: { rows: Row[]; /** Toutes les personnes : le compte de chaque titre ne suit pas le filtre. */ all: Row[]; onOpen: (group: Group) => void }) {
  return (
    // Sous 1280 px, le tableau défile de côté ; au-delà, `clip` rogne les coins sans créer de défilement, pour que ses titres restent collés en haut de la page.
    <div className="card paper max-xl:overflow-x-auto xl:overflow-clip">
      <table className="w-full min-w-[72rem] table-fixed text-sm text-left">
        <colgroup>
          <col className="w-[19%]" />
          {GROUPS.flatMap((g) => g.bases.map((b) => <col key={g.key + b} className={WIDE[g.key + b]} />))}
        </colgroup>
        <thead className="xl:sticky xl:top-16 z-10 bg-tint text-ink">
          <tr>
            <th rowSpan={2} scope="col" className="px-4 pb-2.5 align-bottom">
              Personne
            </th>
            {GROUPS.map((g) => {
              const n = all.filter((r) => openGaps(r, g).length).length;
              return (
                <th key={g.key} colSpan={g.bases.length} scope="colgroup" className={`px-2 pt-2.5 pb-1 text-center ${EDGE}`}>
                  <button type="button" aria-haspopup="dialog" onClick={() => onOpen(g)} className={`btn ${n ? 'btn-primary' : 'btn-quiet'} sm:h-9 px-3 text-sm`}>
                    {g.label} {n > 0 && <span className="tabular-nums">{n}</span>}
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
                g.bases.map((b, i) =>
                  lit(r, g, b) ? (
                    <td key={g.key + b} className={`px-1 py-2 ${i ? '' : EDGE}`}>
                      {/* Fiche pas encore lue : on connaît déjà le compte, pas ce qu'elle contient. */}
                      <Sign cell={r.view[g.key][b]} pending={r.pending && b === 'vpdive' && !(g.key === 'link' && r.match.member)} account={g.key === 'link' && b === 'vpdive'} />
                    </td>
                  ) : (
                    <td key={g.key + b} className={`bg-raised ${i ? '' : EDGE}`} />
                  ),
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SIGNS = { ok: [Check, 'text-ok'], missing: [X, 'text-danger'], diff: [EqualNot, 'text-warn'] } as const;
const TONE: Record<Mark, string> = { ok: 'text-ok', missing: 'text-danger', diff: 'text-warn', na: 'text-muted', info: 'text-muted' };

function Sign({ cell, pending, account }: { cell: Cell; pending: boolean; /** Le compte VPDive : en toutes lettres. */ account: boolean }) {
  if (pending) return <span title="lecture de la fiche" className="block text-center text-muted">…</span>;
  // En toutes lettres : le compte VPDive, et ce qui se montre sans juger (les niveaux de la fiche).
  if (account || cell.mark === 'info') {
    return (
      <span title={cell.text} className={`block truncate text-center ${account ? 'font-medium' : 'text-xs'} ${TONE[cell.mark]}`}>
        {account && cell.mark === 'ok' ? 'Oui' : cell.text}
      </span>
    );
  }
  if (cell.mark === 'na') return <span title={cell.text} className="block text-center text-muted">–</span>;
  const [Icon, tone] = SIGNS[cell.mark];
  return (
    <span title={cell.text} className="flex justify-center">
      <Icon role="img" aria-label={cell.text} className={`w-5 h-5 ${tone}`} />
    </span>
  );
}
