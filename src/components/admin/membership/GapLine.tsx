import { useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { frDate } from '../../../lib/dates';
import { acceptanceOf, isElsewhere, sameName, type CaseCheck, type Gap } from '../../../lib/membership';
import { useMemberSheet } from '../../member/sheetContext';
import { BASES, VPDIVE_MEMBER, todoText, type Group, type Row } from './shared';
import type { MembershipData } from './useMembershipData';

const MON_CLUB = 'https://monclub.ffessm.fr';

/**
 * Le nom ouvre la fiche membre. « Jean Dupont (Michel Dupont) » : entre
 * parenthèses, qui a payé sur HelloAsso quand ce n'est pas la personne (souvent
 * un parent). « Parent de X » : un enfant sans fiche est rattaché à ce compte.
 */
export function PersonName({ row, className = '' }: { row: Row; className?: string }) {
  const { openMember } = useMemberSheet();
  const m = row.match.member ?? row.match.parent;
  const payer = row.p.payerName && !sameName(row.p.payerName, row.p.name) ? `(${row.p.payerName})` : '';
  const note = [payer, row.parentOf.length ? `Parent de ${row.parentOf.join(', ')}` : ''].filter(Boolean).join(' · ');
  return (
    <span className={`flex items-baseline gap-1.5 min-w-0 ${className}`}>
      {m ? (
        <button type="button" aria-haspopup="dialog" onClick={() => openMember({ uct: m.id, name: m.name, picture: m.picture })} className="truncate shrink-0 max-w-full text-left font-semibold text-ink hover:text-brand hover:underline" title={row.p.name}>
          {row.p.name}
        </button>
      ) : (
        <span className="truncate shrink-0 max-w-full font-semibold text-ink" title={row.p.name}>
          {row.p.name}
        </span>
      )}
      {note && (
        <span className="truncate text-muted" title={note}>
          {note}
        </span>
      )}
    </span>
  );
}

/**
 * Une ligne de fenêtre. Les mêmes colonnes dans tous les groupes et toutes les
 * sections : case à cocher, personne, ce que dit chaque base, ce qu'il y a à faire, l'action.
 */
export function Line({ row, group, tick, sub, todo, action }: { row: Row; group: Group; tick?: ReactNode; /** Sous le nom. */ sub?: ReactNode; todo: ReactNode; action: ReactNode }) {
  return (
    <tr className="border-t border-line align-top">
      <td className="py-2.5">{tick}</td>
      <th scope="row" className="py-2.5 pr-4 font-normal">
        <PersonName row={row} />
        {sub}
      </th>
      {BASES.map((b) => (
        <td key={b} className="py-2.5 pr-4 text-muted break-words">
          {/* Sans compte, il n'y a pas de fiche à lire : la colonne VPDive dit où en est le compte (« Aucun », « À relier »…). */}
          {row.view[b === 'vpdive' && !row.match.member ? 'link' : group.key][b].text}
        </td>
      ))}
      <td className="py-2.5 pr-4">{todo}</td>
      <td className="py-2.5">
        <span className="flex flex-wrap justify-end gap-2">{action}</span>
      </td>
    </tr>
  );
}

/** Un écart que la fenêtre n'écrit pas : aller le régler, ou ne plus le proposer ; ignoré : qui, quand, pourquoi, et le reproposer. */
export function GapLine({ row, gap, group, data }: { row: Row; gap: Gap; group: Group; data: MembershipData }) {
  const { season, checks, saveCheck, blocked } = data;
  const { key, check } = acceptanceOf(row.p, gap, season, checks);
  const why = gap.fix && blocked(gap.fix);
  const member = row.match.member;
  return (
    <Line
      row={row}
      group={group}
      todo={
        <>
          <p className="text-ink">{todoText(gap)}</p>
          {why && !check && <p className="text-warn">{why}</p>}
          {check && (
            <p className="text-muted">
              Ignoré par {check.by} le {frDate(check.at)}
            </p>
          )}
          {check && <Comment check={check} onSave={(comment) => void saveCheck(key, undefined, comment, gap.sig)} />}
        </>
      }
      action={
        check ? (
          <button type="button" onClick={() => void saveCheck(key, false, '')} className="btn btn-quiet sm:h-9 text-sm">
            Reproposer
          </button>
        ) : (
          <>
            {isElsewhere(gap) ? <Away href={MON_CLUB} label="Mon Club" /> : member && <Away href={VPDIVE_MEMBER(member.id)} label="Fiche VPDive" />}
            <Ignore row={row} gap={gap} data={data} />
          </>
        )
      }
    />
  );
}

function Away({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="btn btn-quiet sm:h-9 text-sm">
      {label} <ExternalLink className="w-4 h-4" />
    </a>
  );
}

/** Ne plus proposer cet écart, pour la saison ; il revient si ses valeurs changent (un compte apparaît, une autre assurance…). */
export function Ignore({ row, gap, data }: { row: Row; gap: Gap; data: MembershipData }) {
  return (
    <button type="button" onClick={() => void data.saveCheck(acceptanceOf(row.p, gap, data.season, data.checks).key, true, '', gap.sig)} className="btn btn-quiet sm:h-9 text-sm">
      Ignorer
    </button>
  );
}

/** Pourquoi l'écart est laissé tel quel (facultatif), enregistré en quittant le champ. */
function Comment({ check, onSave }: { check: CaseCheck; onSave: (comment: string) => void }) {
  const [comment, setComment] = useState(check.comment);
  // Changé ailleurs (autre admin, enregistrement) : le champ le reprend, pendant le rendu.
  const [shown, setShown] = useState(check.comment);
  if (check.comment !== shown) {
    setShown(check.comment);
    setComment(check.comment);
  }
  return (
    <input
      value={comment}
      onChange={(e) => setComment(e.target.value)}
      onBlur={() => comment !== check.comment && onSave(comment)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      placeholder="Commentaire"
      aria-label="Commentaire de l’écart ignoré"
      className="field sm:h-9 mt-1 w-full max-w-80 text-sm"
    />
  );
}
