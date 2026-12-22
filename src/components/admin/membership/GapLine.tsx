import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { frDate } from '../../../lib/dates';
import { acceptanceOf, isElsewhere, type CaseCheck, type Gap } from '../../../lib/membership';
import { useMemberSheet } from '../../member/sheetContext';
import { VPDIVE_MEMBER, gapText, type Row } from './shared';
import type { MembershipData } from './useMembershipData';

const MON_CLUB = 'https://monclub.ffessm.fr';

/** Le nom ouvre la fiche membre ; « Parent de X » quand un enfant est rattaché à ce compte. */
export function PersonName({ row, className = '' }: { row: Row; className?: string }) {
  const { openMember } = useMemberSheet();
  const m = row.match.member ?? row.match.parent;
  const note = row.parentOf.length ? `Parent de ${row.parentOf.join(', ')}` : row.match.parent ? `compte de ${row.match.parent.name}` : '';
  return (
    <span className={`flex items-baseline gap-2 min-w-0 ${className}`}>
      {m ? (
        <button type="button" aria-haspopup="dialog" onClick={() => openMember({ uct: m.id, name: m.name, picture: m.picture })} className="truncate text-left font-semibold text-ink hover:text-brand hover:underline" title={row.p.name}>
          {row.p.name}
        </button>
      ) : (
        <span className="truncate font-semibold text-ink" title={row.p.name}>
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

function VpdiveLink({ uct, className = '' }: { uct: string; className?: string }) {
  return (
    <a href={VPDIVE_MEMBER(uct)} target="_blank" rel="noreferrer" className={`btn btn-quiet sm:h-9 text-sm ${className}`}>
      Ouvrir la fiche VPDive <ExternalLink className="w-4 h-4" />
    </a>
  );
}

function MonClubLink() {
  return (
    <a href={MON_CLUB} target="_blank" rel="noreferrer" className="btn btn-quiet sm:h-9 text-sm">
      Mon Club <ExternalLink className="w-4 h-4" />
    </a>
  );
}

/** Un écart que la fenêtre n'écrit pas : aller le régler, ne plus le proposer ; ignoré : qui, quand, pourquoi, et le reproposer. */
export function GapLine({ row, gap, data }: { row: Row; gap: Gap; data: MembershipData }) {
  const { season, checks, saveCheck, blocked } = data;
  const { key, check } = acceptanceOf(row.p, gap, season, checks);
  const why = gap.fix && blocked(gap.fix);
  const member = row.match.member;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
      <PersonName row={row} className="w-52" />
      <div className="flex-1 min-w-64">
        <p className="text-ink">{gapText(row, gap)}</p>
        {why && !check && <p className="text-warn">{why}</p>}
        {check && (
          <p className="text-muted">
            Ignoré par {check.by} le {frDate(check.at)}
          </p>
        )}
      </div>
      {check ? (
        <>
          <Comment check={check} onSave={(comment) => void saveCheck(key, undefined, comment, gap.sig)} />
          <button type="button" onClick={() => void saveCheck(key, false, '')} className="btn btn-quiet sm:h-9 text-sm">
            Reproposer
          </button>
        </>
      ) : (
        <>
          {isElsewhere(gap) ? (
            <MonClubLink />
          ) : (
            member && <VpdiveLink uct={member.id} />
          )}
          <button type="button" onClick={() => void saveCheck(key, true, '', gap.sig)} className="btn btn-quiet sm:h-9 text-sm">
            Ignorer
          </button>
        </>
      )}
    </li>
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
      className="field sm:h-9 w-64 text-sm"
    />
  );
}
